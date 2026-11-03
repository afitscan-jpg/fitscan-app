// node tests/barcode.test.js — only real retail barcodes reach /scan: the right
// symbology, the right length, and a GS1 check digit that adds up.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/barcode.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { validRetailBarcode, gs1CheckDigitOk, upcEToUpcA, isRetailGtin } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

console.log('## real packs');
t('the field report: 8909081007873 (EAN-13) is valid', validRetailBarcode('8909081007873', 'ean13') === '8909081007873');
for (const c of ['8901491361026', '8901725118938', '8906010500016', '8906010502294']) t(`Indian chips ${c}`, validRetailBarcode(c, 'ean13') === c);
t('EAN-8 96385074', validRetailBarcode('96385074', 'ean8') === '96385074');
t('UPC-A 036000291452', validRetailBarcode('036000291452', 'upc_a') === '036000291452');
t('UPC-A in EAN-13 form 0036000291452', validRetailBarcode('0036000291452', 'upc_a') === '0036000291452');
t('UPC-E 04252614 expands to 042100005264', upcEToUpcA('04252614') === '042100005264' && validRetailBarcode('04252614', 'upc_e') === '04252614');

t('isRetailGtin: EAN-13, UPC-E, and not a misread', isRetailGtin('8909081007873') && isRetailGtin('04252614') && !isRetailGtin('8909081007874') && !isRetailGtin('04252615'));

console.log('## dropped');
t('one digit misread (…874)', validRetailBarcode('8909081007874', 'ean13') === null);
t('two digits swapped', validRetailBarcode('8909081008773', 'ean13') === null);
t('wrong length for the type', validRetailBarcode('890908100787', 'ean13') === null);
t('QR / code128 never reach the server', validRetailBarcode('8909081007873', 'qr') === null && validRetailBarcode('8909081007873', 'code128') === null);
t('letters', validRetailBarcode('89090810078A3', 'ean13') === null);
t('UPC-E with a bad check digit', validRetailBarcode('04252615', 'upc_e') === null);
t('UPC-E needs number system 0 or 1', upcEToUpcA('24252614') === null);
t('empty', validRetailBarcode('', 'ean13') === null && !gs1CheckDigitOk(''));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
