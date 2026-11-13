use super::*;
use std::{collections::BTreeSet,path::Path};

// A journal contains hashes and remote revision metadata, never file contents or
// credentials. It bridges an atomic document replacement and baseline storage.
#[derive(Serialize, Deserialize)]
struct DownloadCommit {
    subject: String,
    id: String,
    root: String,
    association: String,
    path: String,
    before: Option<String>,
    after: Option<Baseline>,
}
impl CloudManager {
    fn journal_directory(&self, binding: &Binding) -> PathBuf {
        self.0.root.join("sync-journal").join(hash(format!("{}:{}:{}", binding.subject, binding.id, binding.root).as_bytes()))
    }
    fn journal_path(&self, binding: &Binding, path: &str) -> PathBuf {
        self.journal_directory(binding).join(format!("{}.json",hash(path.as_bytes())))
    }
    fn baseline_commit(&self, binding: &mut Binding, path: &str, after: Option<Baseline>) -> Result<(), String> {
        match after { Some(base) => { binding.baseline.insert(path.into(),base); }, None => { binding.baseline.remove(path); } }
        let mut state=self.0.state.lock().unwrap();
        let current=state.bindings.iter_mut().find(|b|b.id==binding.id&&b.subject==binding.subject&&b.root==binding.root&&b.association==binding.association).ok_or("同步关联已改变，恢复记录已保留")?;
        current.baseline=binding.baseline.clone();
        drop(state);
        self.persist_bindings()
    }
    pub(super) fn apply_download_commit(&self, session:&Session, binding:&mut Binding, root:&Path, path:&str, before:Option<&str>, bytes:Option<&[u8]>, etag:Option<&str>) -> Result<(),String> {
        let _commit=self.commit_guard()?;
        let _disk=crate::file_mutation::lock();
        self.require_binding(session,binding)?;
        let after=bytes.map(|data|Baseline{hash:hash(data),etag:etag.unwrap_or_default().into(),directory:false});
        if bytes.is_some()&&etag.is_none(){return Err("云端版本缺失，未替换本地文件".into())}
        let record=DownloadCommit{subject:binding.subject.clone(),id:binding.id.clone(),root:binding.root.clone(),association:binding.association.clone(),path:path.into(),before:before.map(str::to_string),after:after.clone()};
        let file=self.journal_path(binding,path);
        fs::create_dir_all(file.parent().ok_or("恢复目录无效")?).map_err(|_|"无法保存同步恢复记录")?;
        credentials::write_private(&file,&serde_json::to_vec(&record).map_err(|_|"无法保存同步恢复记录")?)?;
        self.apply_download_locked(root,path,before,bytes)?;
        self.baseline_commit(binding,path,after)?;
        fs::remove_file(file).map_err(|_|"文件已更新，同步恢复记录待清理".into())
    }
    pub(super) fn recover_downloads(&self, session:&Session, binding:&mut Binding) -> Result<BTreeSet<String>,String> {
        let _commit=self.commit_guard()?;
        let _disk=crate::file_mutation::lock();
        self.require_binding(session,binding)?;
        let root=Path::new(&binding.root);
        if fs::canonicalize(root).map_err(|_|"本地目录不可读")?!=root{return Err("本地目录已被重定向，恢复记录已保留".into())}
        let folder=self.journal_directory(binding);
        if !folder.exists(){return Ok(BTreeSet::new())}
        let mut blocked=BTreeSet::new();
        for entry in fs::read_dir(folder).map_err(|_|"无法读取同步恢复记录")? {
            let entry=entry.map_err(|_|"无法读取同步恢复记录")?;
            if !entry.file_type().map_err(|_|"无法检查同步恢复记录")?.is_file(){return Err("同步恢复记录类型无效".into())}
            let bytes=fs::read(entry.path()).map_err(|_|"无法读取同步恢复记录")?;
            if bytes.len()>16384{return Err("同步恢复记录过大".into())}
            let record:DownloadCommit=serde_json::from_slice(&bytes).map_err(|_|"同步恢复记录损坏，原文件已保留")?;
            super::sync::valid_path(&record.path)?;
            if record.subject!=binding.subject||record.id!=binding.id||record.root!=binding.root||entry.path()!=self.journal_path(binding,&record.path){return Err("同步恢复记录与工作区不匹配".into())}
            let file=super::sync::target(Path::new(&binding.root),&record.path)?;
            let actual=if file.is_file(){Some(hash(&super::sync::read_local(&file)?))}else if !file.exists(){None}else{Some("directory".into())};
            let intended=record.after.as_ref().map(|base|base.hash.as_str());
            if record.association==binding.association&&actual.as_deref()==intended {
                self.baseline_commit(binding,&record.path,record.after)?;
                fs::remove_file(entry.path()).map_err(|_|"同步恢复记录待清理")?;
            }else if record.association==binding.association&&actual==record.before {
                // Replacement did not happen. A normal conditional sync may retry.
                fs::remove_file(entry.path()).map_err(|_|"同步恢复记录待清理")?;
            }else{
                // An edit or reassociation makes the crash boundary ambiguous.
                // Preserve this file and permit the existing explicit resolution.
                binding.conflicts.insert(record.path.clone(),"上次同步提交中断后文件或关联有变化，请选择保留本机或采用云端；其他文件继续同步".into());
                blocked.insert(record.path);
            }
        }
        Ok(blocked)
    }
    pub(super) fn clear_download_journal(&self,binding:&Binding,path:&str)->Result<(),String>{
        match fs::remove_file(self.journal_path(binding,path)){Ok(())=>Ok(()),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),Err(_)=>Err("同步结果已保存，恢复记录待清理".into())}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture{root:PathBuf,manager:CloudManager,session:Session,binding:Binding}
    impl Fixture{
        fn new()->Self{
            let root=std::env::temp_dir().join(format!("serein-journal-{}",random(12).unwrap()));
            fs::create_dir_all(root.join("files")).unwrap();
            let files=fs::canonicalize(root.join("files")).unwrap();
            let manager=CloudManager::new(root.join("state")).unwrap();
            let session=Session{device:None,epoch:0,access_token:"fixture-access".into(),refresh_token:"fixture-refresh".into(),refresh_pending:false,expires_at:now()+3600,subject:"fixture-user".into(),email:"fixture@example.invalid".into()};
            let binding=Binding{association:"fixture-association".into(),id:"12".into(),name:"Fixture".into(),root:files.to_string_lossy().into(),subject:session.subject.clone(),paused:false,last_sync:None,error:None,conflicts:BTreeMap::new(),issues:BTreeMap::new(),baseline:BTreeMap::new()};
            {let mut state=manager.0.state.lock().unwrap();state.session=Some(session.clone());state.catalog.online=true;state.bindings.push(binding.clone());}
            Self{root,manager,session,binding}
        }
        fn intent(&self,before:Option<&[u8]>,after:Option<&[u8]>){
            let file=self.manager.journal_path(&self.binding,"a.md");fs::create_dir_all(file.parent().unwrap()).unwrap();
            let record=DownloadCommit{subject:self.binding.subject.clone(),id:self.binding.id.clone(),root:self.binding.root.clone(),association:self.binding.association.clone(),path:"a.md".into(),before:before.map(hash),after:after.map(|b|Baseline{hash:hash(b),etag:"fixture-etag".into(),directory:false})};
            credentials::write_private(&file,&serde_json::to_vec(&record).unwrap()).unwrap();
        }
    }
    impl Drop for Fixture{fn drop(&mut self){let _=fs::remove_dir_all(&self.root);}}
    #[test]
    fn applied_write_and_delete_recover_baseline_without_rewriting_documents(){
        let mut f=Fixture::new();let path=Path::new(&f.binding.root).join("a.md");
        f.intent(Some(b"old"),Some(b"new"));fs::write(&path,b"new").unwrap();
        assert!(f.manager.recover_downloads(&f.session,&mut f.binding).unwrap().is_empty());
        assert_eq!(f.binding.baseline["a.md"].hash,hash(b"new"));
        assert_eq!(fs::read(&path).unwrap(),b"new");
        f.intent(Some(b"new"),None);fs::remove_file(&path).unwrap();
        assert!(f.manager.recover_downloads(&f.session,&mut f.binding).unwrap().is_empty());
        assert!(!f.binding.baseline.contains_key("a.md"));
    }
    #[test]
    fn unapplied_intent_is_cleared_and_ambiguous_edit_is_preserved(){
        let mut f=Fixture::new();let path=Path::new(&f.binding.root).join("a.md");
        fs::write(&path,b"old").unwrap();f.intent(Some(b"old"),Some(b"cloud"));
        assert!(f.manager.recover_downloads(&f.session,&mut f.binding).unwrap().is_empty());
        assert!(!f.binding.baseline.contains_key("a.md"));
        f.intent(Some(b"old"),Some(b"cloud"));fs::write(&path,b"edited").unwrap();
        let blocked=f.manager.recover_downloads(&f.session,&mut f.binding).unwrap();
        assert!(blocked.contains("a.md"));assert!(f.binding.conflicts.contains_key("a.md"));assert_eq!(fs::read(&path).unwrap(),b"edited");
        let root=PathBuf::from(&f.binding.root);
        f.manager.apply_download_commit(&f.session,&mut f.binding,&root,"b.md",None,Some(b"unrelated"),Some("etag-b")).unwrap();
        assert_eq!(fs::read(root.join("b.md")).unwrap(),b"unrelated");
        assert!(f.manager.journal_path(&f.binding,"a.md").is_file());
    }
    #[test]
    fn changed_account_cannot_commit_or_recover_old_documents(){
        let mut f=Fixture::new();let root=PathBuf::from(&f.binding.root);
        f.intent(None,Some(b"cloud"));f.manager.0.session_epoch.store(1,Ordering::SeqCst);
        assert!(f.manager.apply_download_commit(&f.session,&mut f.binding,&root,"a.md",None,Some(b"cloud"),Some("etag")).is_err());
        assert!(f.manager.recover_downloads(&f.session,&mut f.binding).is_err());assert!(!root.join("a.md").exists());
    }
}
