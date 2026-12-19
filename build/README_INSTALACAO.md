# Instalação NexFatura Desktop v1.27.7

## Opção 1 — Instalador PowerShell (recomendado)
```powershell
# Extrair o ZIP e executar:
PowerShell -ExecutionPolicy Bypass -File build\install.ps1
```

O instalador:
- Copia os arquivos para `C:\Program Files\NexFatura\`
- Cria atalho na Área de Trabalho e Menu Iniciar
- Registra no Painel de Controle → Desinstalar Programas
- Cria `uninstall.ps1` para remoção limpa

## Opção 2 — Execução portável
Execute diretamente: `dist\win-unpacked\NexFatura.exe`
Não requer instalação, basta rodar o executável.

## Atualização automática
O `dist\latest.yml` está configurado para o `electron-updater`.
Quando houver internet, o .exe verificará atualizações no GitHub Releases.

## Desinstalação
Execute: `C:\Program Files\NexFatura\uninstall.ps1`

---
Versão: 1.27.7 | Build: 2026-12-19
