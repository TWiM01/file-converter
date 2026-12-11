// Which conversions are offered for each kind of input file.

export const KINDS = {
  document: ['docx', 'doc', 'odt', 'rtf', 'txt', 'html', 'htm'],
  spreadsheet: ['xlsx', 'xls', 'ods', 'csv'],
  presentation: ['pptx', 'ppt', 'odp'],
  pdf: ['pdf'],
  image: ['jpg', 'jpeg', 'png'],
};

// value: what the code does; label: what the user sees.
const TARGETS = {
  document: [
    ['pdf', 'PDF'], ['docx', 'Word (.docx)'], ['doc', 'Word 97 (.doc)'], ['odt', 'OpenDocument (.odt)'],
    ['rtf', 'Rich text (.rtf)'], ['txt', 'Plain text (.txt)'], ['html', 'Web page (.html)'], ['images', 'Images (PNG per page, .zip)'],
  ],
  spreadsheet: [
    ['pdf', 'PDF'], ['xlsx', 'Excel (.xlsx)'], ['xls', 'Excel 97 (.xls)'], ['ods', 'OpenDocument (.ods)'],
    ['csv', 'CSV (first sheet)'], ['html', 'Web page (.html)'],
  ],
  presentation: [
    ['pdf', 'PDF'], ['pptx', 'PowerPoint (.pptx)'], ['ppt', 'PowerPoint 97 (.ppt)'], ['odp', 'OpenDocument (.odp)'],
    ['images', 'Images (PNG per slide, .zip)'],
  ],
  pdf: [['images', 'Images (PNG per page, .zip)'], ['split', 'Split into single pages (.zip)'], ['txt', 'Extract text (.txt)']],
  image: [['pdf', 'PDF']],
};

export function extOf(name) {
  const m = /\.([^.]+)$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

export function kindOf(name) {
  const ext = extOf(name);
  for (const [kind, exts] of Object.entries(KINDS)) if (exts.includes(ext)) return kind;
  return null;
}

export function targetsFor(name) {
  const kind = kindOf(name);
  if (!kind) return [];
  const ext = extOf(name) === 'htm' ? 'html' : extOf(name) === 'jpeg' ? 'jpg' : extOf(name);
  return TARGETS[kind].filter(([v]) => v !== ext);
}

export const ACCEPT = Object.values(KINDS).flat().map((e) => '.' + e).join(',');

export const MIME = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf',
  txt: 'text/plain', html: 'text/html', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel', ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
  odp: 'application/vnd.oasis.opendocument.presentation', zip: 'application/zip', png: 'image/png',
};
