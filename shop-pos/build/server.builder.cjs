// electron-builder configuration for "ShopPOS Server" (the shop server + owner dashboard + optional billing screen).
/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'in.shoppos.server',
  productName: 'ShopPOS Server',
  executableName: 'ShopPOS Server',
  copyright: 'ShopPOS',
  directories: { output: 'release/server', buildResources: 'build' },
  extraMetadata: { main: 'dist/electron/main-server.cjs', name: 'shoppos-server' },
  files: ['dist/ui/**', 'dist/electron/main-server.cjs', 'dist/electron/preload.cjs', 'build/icons/server.png', 'package.json', '!**/*.map'],
  asar: true,
  npmRebuild: false,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icons/server.ico',
  },
  nsis: {
    oneClick: false,
    perMachine: true,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'ShopPOS Server',
    // Shop data lives in %APPDATA%\ShopPOS Server and is never deleted by the uninstaller.
    deleteAppDataOnUninstall: false,
    include: 'build/installer-server.nsh',
    artifactName: 'ShopPOS-Server-Setup-${version}.${ext}',
    installerIcon: 'build/icons/server.ico',
    uninstallerIcon: 'build/icons/server.ico',
  },
  linux: { target: ['dir'], icon: 'build/icons/server.png', category: 'Office' },
};
