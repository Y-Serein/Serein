# Serein Desktop

Serein is a local-first Markdown writing desktop app.

## Highlights

- Tauri 2 desktop shell with React and TypeScript.
- CodeMirror 6 Rich Edit and Source Edit modes backed by one Markdown buffer.
- Local Vault browsing with lazy-loaded directory trees.
- Outline, backlinks, and local graph views.
- Chinese/English interface language switching.
- Configurable editor font, font size, theme, and layout.
- Markdown/Text file association for `.md`, `.markdown`, and `.txt`.

## User Manual

Open `Help -> User manual` in Serein. The manual is bundled as `public/vault-quickstart.html` and includes a complete feature guide plus an editable Markdown practice area.

## Screenshot

Screenshot placeholder: add a release screenshot after Windows GUI verification.

## Install

Download link placeholder: publish the signed Windows installer after release validation.

Expected Windows installer path after packaging:

```text
src-tauri\target\release\bundle\nsis\Serein_<version>_x64-setup.exe
```

## Development

Install dependencies:

```bash
npm ci
```

Run frontend tests independently:

```bash
npm test
```

Build the frontend, including TypeScript validation:

```bash
npm run build
```

After the frontend build, check Tauri/Rust on Linux:

```bash
cd src-tauri
env CARGO_TARGET_DIR=/tmp/serein-tauri-target cargo check --locked
```

Run the desktop app in development mode only when interactive GUI testing is needed:

```bash
npm run tauri:dev
```
