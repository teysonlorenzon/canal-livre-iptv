const { Buffer } = require('node:buffer');
const fs = require('node:fs');
const path = require('node:path');
const ResEdit = require('resedit');

/**
 * Troca o ícone do Electron pelo do Zapp IPTV dentro do `.exe` do Windows.
 * Faz o que o `signAndEditExecutable` faria, mas sem depender do wine no Linux.
 * @param context Contexto do electron-builder (`appOutDir`, `electronPlatformName`, `packager`).
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const executablePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconPath = path.join(context.packager.projectDir, 'apps/desktop/build/icon.ico');
  const executable = ResEdit.NtExecutable.from(fs.readFileSync(executablePath));
  const resources = ResEdit.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const [currentGroup] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    currentGroup.id,
    currentGroup.lang,
    iconFile.icons.map(icon => icon.data),
  );
  resources.outputResource(executable);
  fs.writeFileSync(executablePath, Buffer.from(executable.generate()));
};
