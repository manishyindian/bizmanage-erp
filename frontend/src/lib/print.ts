export function printRecord(
  title: string,
  companyName: string,
  rows: Array<[string, string]>,
  extra?: SVGElement,
): void {
  const printWindow = window.open('', '_blank', 'width=760,height=760')
  if (!printWindow) throw new Error('Allow pop-ups to print this document.')

  const printDocument = printWindow.document
  printDocument.open()
  printDocument.write(`<!doctype html><html><head><meta charset="utf-8"><title></title><style>
    body{font-family:Arial,sans-serif;color:#172334;padding:30px}
    main{max-width:680px;margin:0 auto}
    h1{font-size:22px;margin:0 0 6px}
    h2{font-size:17px;margin:26px 0 14px}
    p{color:#64748b;font-size:12px}
    table{width:100%;border-collapse:collapse;margin-top:18px}
    th,td{border:1px solid #d6dde5;padding:10px;text-align:left;font-size:12px}
    th{width:38%;background:#f4f7f9}
    .barcode{margin-top:24px;text-align:center}
    @media print{body{padding:10mm}}
  </style></head><body></body></html>`)
  printDocument.close()
  printDocument.title = title

  const main = printDocument.createElement('main')
  const company = printDocument.createElement('p')
  company.textContent = companyName
  const heading = printDocument.createElement('h1')
  heading.textContent = title
  const table = printDocument.createElement('table')
  const body = printDocument.createElement('tbody')
  rows.forEach(([label, value]) => {
    const row = printDocument.createElement('tr')
    const header = printDocument.createElement('th')
    const cell = printDocument.createElement('td')
    header.textContent = label
    cell.textContent = value
    row.append(header, cell)
    body.append(row)
  })
  table.append(body)
  main.append(company, heading, table)
  if (extra) {
    const barcode = printDocument.createElement('div')
    barcode.className = 'barcode'
    barcode.append(printDocument.importNode(extra, true))
    main.append(barcode)
  }
  printDocument.body.replaceChildren(main)
  printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true })
  printWindow.focus()
  window.setTimeout(() => printWindow.print(), 100)
}
