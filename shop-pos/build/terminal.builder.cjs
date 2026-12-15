// electron-builder configuration for "ShopPOS Terminal" (a billing counter that connects to the server).
/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'in.shoppos.terminal',
  productName: 'ShopPOS Terminal',
  executableName: 'ShopPOS Terminal',
  copyright: 'ShopPOS',
  directories: { output: 'release/terminal', buildResources: 'build' },
  extraMetadata: { main: 'dist/electron/main-terminal.cjs', name: 'shoppos-terminal' },
  files: ['dist/ui/**', 'dist/electron/main-terminal.cjs', 'dist/electron/preload.cjs', 'build/icons/terminal.png', 'package.json', '!**/*.map'],
  asar: true,
  npmRebuild: false,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icons/terminal.ico',
  },
  nsis: {
    oneClick: false,
    perMachine: true,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'ShopPOS Terminal',
    // Shop data lives in %APPDATA%\ShopPOS Terminal and is never deleted by the uninstaller.
    deleteAppDataOnUninstall: false,
    artifactName: 'ShopPOS-Terminal-Setup-${version}.${ext}',
    installerIcon: 'build/icons/terminal.ico',
    uninstallerIcon: 'build/icons/terminal.ico',
  },
  linux: { target: ['dir'], icon: 'build/icons/terminal.png', category: 'Office' },
};
