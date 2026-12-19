'use strict';
const qrcode = require('../vendor/qrcode');

/** Two modules per character, dark on light, with the quiet zone scanners need. */
function drawQR(text) {
  const qr = qrcode(0, 'L');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const dark = (r, c) => r >= 0 && c >= 0 && r < size && c < size && qr.isDark(r, c);
  const rows = [];
  for (let r = -2; r < size + 2; r += 2) {
    let row = '';
    for (let c = -2; c < size + 2; c++) row += [' ', '▄', '▀', '█'][dark(r, c) * 2 + dark(r + 1, c)];
    rows.push(`\x1b[30;107m${row}\x1b[0m`);
  }
  return rows.join('\n');
}

/** Prints a pairing link as a QR code and as text. */
function showPairing(link) {
  console.log('\nScan this with the iPhone Camera app. Anyone who has it can see your status, so do not share or film it.\n');
  console.log(drawQR(link));
  console.log(`\nOr paste this link into the app:\n${link}\n`);
}

module.exports = { drawQR, showPairing };
