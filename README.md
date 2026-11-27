# NexFatura Desktop (Windows)

Versão `.exe` do **NexFatura PDV** para Windows. Mesmas funções do APK, com:

- **Impressora térmica USB / Windows** (driver do sistema, via `window.print`)
- **Leitor de código de barras como teclado (HID)** — funciona em qualquer campo do PDV
- **Licença obrigatória** (mesma chave `NXF-...` do NexFatura Control)
- **System tray**, **auto-start opcional**, **notificações** e **auto-update**
- Dados locais (IndexedDB no perfil do Electron) — continua funcionando offline

## Estrutura

- `electron/main.js` — janela, tray, auto-start, servidor HTTP local do bundle, auto-update
- `electron/preload.js` — ponte segura: impressão Windows, notificações
- `www/` — cópia do bundle do app Cordova + `cordova-shim.js` (emula Cordova no desktop)
- `cordova-shim.js` — origem do shim (copiada para `www/` por `sync-bundle.js`)
- `build/icon.ico` — ícone
- `sync-bundle.js` — sincroniza `../app-cordova/www` para `www/`

## Desenvolvimento

```powershell
cd nexfatura-desktop
npm install
npm start
```

## Gerar o instalador (NSIS)

```powershell
npm run dist
```

O instalador fica em `dist/NexFatura Setup 1.18.0.exe`.

## Atualizar o bundle do PDV

Sempre que o app Cordova mudar:

```powershell
cd ../app-cordova
npm run bundle
cd ../nexfatura-desktop
node sync-bundle.js
npm run dist
```

## Impressão fiscal e leitor USB (v1.21)

- A fatura é impressa em **2 vias** (cliente e empresa), com QR fiscal (`docNo + hash + NIF + total`) desenhado no HTML enviado ao driver Windows.
- Leitor de código de barras **USB HID**: oElectron deteta automaticamente o leitor, lê o código (terminado em Enter) e injeta-o no PDV — não depende do foco nem de modo teclado.

## Sincronização Celular + Desktop (v1.19)

O celular (APK) e o desktop usam a **mesma licença** e a mesma chave de cifra (PIN do admin). Na tela **Definições → Sincronizar Celular + Desktop**:

- **Sincronizar pela Internet**: envia e recebe um snapshot cifrado via `nexfatura-control`.
- **Exportar/Importar USB (.enc)**: grava/ler ficheiros cifrados em `Download/NexFatura/` (ponte Electron) ou transfere o `.enc` no celular.

Os documentos fiscais nunca são alterados (append-only); só são importados os que faltam.

## Auto-update

O `electron-updater` verifica releases no repositório GitHub `nexfatura-desktop`.
Para publicar, crie um Release com o `.exe` e o `latest.yml` gerados pelo `electron-builder`.

## Notas

- O painel administrativo (`nexfatura-control`) é uma área separada e não é mostrado aos utilizadores do PDV.
- A impressão usa o driver Windows; configure a impressora térmica como impressora padrão no Windows.
- O leitor HID deve estar configurado para "enviar ENTER" após a leitura (padrão na maioria dos leitores).
