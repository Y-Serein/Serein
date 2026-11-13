use std::{fs, path::Path};

// An OS-held lock survives no process crash and is never removed while held.
// File existence/PID files alone cannot provide this ownership guarantee.
pub(super) struct Owner { _file:fs::File }
impl Owner {
    pub(super) fn acquire(root:&Path)->Result<Self,String>{
        fs::create_dir_all(root).map_err(|_|"无法创建登录状态目录")?;
        let path=root.join("session-owner.lock");
        if fs::symlink_metadata(&path).is_ok_and(|m|m.file_type().is_symlink()){return Err("登录状态锁路径无效".into())}
        let mut options=fs::OpenOptions::new();options.read(true).write(true).create(true);
        #[cfg(unix)] {use std::os::unix::fs::{OpenOptionsExt,PermissionsExt};options.mode(0o600);fs::set_permissions(root,fs::Permissions::from_mode(0o700)).map_err(|_|"无法保护登录状态目录")?;}
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;options.share_mode(0);}
        let file=options.open(path).map_err(|_|"另一个进程正在管理此登录目录，请返回该窗口，或使用独立数据目录")?;
        #[cfg(unix)] {
            use std::os::fd::AsRawFd;
            extern "C" {fn flock(fd:i32,operation:i32)->i32;}
            // LOCK_EX | LOCK_NB on supported Linux/macOS desktop targets.
            if unsafe{flock(file.as_raw_fd(),2|4)}!=0{return Err("另一个进程正在管理此登录目录，请返回该窗口，或使用独立数据目录".into())}
        }
        Ok(Self{_file:file})
    }
}

#[cfg(windows)]
fn protect(input: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    use std::{ffi::c_void, ptr};
    #[repr(C)]
    struct Blob {
        len: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            description: *const u16,
            entropy: *const Blob,
            reserved: *mut c_void,
            prompt: *const c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            description: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut c_void,
            prompt: *const c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
    }
    let blob = Blob {
        len: u32::try_from(input.len()).map_err(|_| "登录状态过大")?,
        data: input.as_ptr() as *mut u8,
    };
    let mut output = Blob {
        len: 0,
        data: ptr::null_mut(),
    };
    // User-bound DPAPI; no machine-wide flag or interactive prompts.
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(
                &blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                1,
                &mut output,
            )
        } else {
            CryptProtectData(
                &blob,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                1,
                &mut output,
            )
        }
    };
    if ok == 0 {
        return Err("无法访问本机加密登录状态，请重新登录".into());
    }
    let result = unsafe { std::slice::from_raw_parts(output.data, output.len as usize).to_vec() };
    unsafe {
        LocalFree(output.data.cast());
    }
    Ok(result)
}

pub fn write_private(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("本机状态目录无效")?;
    fs::create_dir_all(parent).map_err(|_| "无法创建本机状态目录")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
            .map_err(|_| "无法保护本机状态目录")?;
    }
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("本机状态路径无效".into());
    }
    let mut nonce = [0u8; 12];
    getrandom::getrandom(&mut nonce).map_err(|_| "无法创建本机状态文件")?;
    let suffix = nonce.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let temporary = parent.join(format!(".state-{suffix}.pending"));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    let mut file = options.open(&temporary).map_err(|_| "无法保存本机状态")?;
    let outcome = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    if outcome.is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("本机状态未完整保存".into());
    }
    #[cfg(windows)]
    let result = {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
        }
        let from: Vec<u16> = temporary.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0x1 | 0x8) } == 0 {
            Err(std::io::Error::last_os_error())
        } else {
            Ok(())
        }
    };
    #[cfg(not(windows))]
    let result = fs::rename(&temporary, path);
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("本机状态未能提交，原状态已保留".into());
    }
    #[cfg(unix)]
    {
        if let Ok(directory) = fs::File::open(parent) {
            directory.sync_all().map_err(|_| "本机状态持久化未确认")?;
        }
    }
    Ok(())
}
pub fn save(path: &Path, data: &[u8]) -> Result<(), String> {
    #[cfg(windows)]
    let bytes = protect(data, false)?;
    #[cfg(not(windows))]
    let bytes = data.to_vec();
    write_private(path, &bytes)
}
pub fn load(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取本机登录状态".into()),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 65536 {
        return Err("本机登录状态无效".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err("本机登录状态权限过宽，请重新登录".into());
        }
    }
    let bytes = fs::read(path).map_err(|_| "无法读取登录状态")?;
    #[cfg(windows)]
    let bytes = protect(&bytes, true)?;
    Ok(Some(bytes))
}
