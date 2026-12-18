import { formatISTDate, type PaginatedUserRow } from '@/services/userService'

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  setTimeout(() => {
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }, 400)
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Downloads a UTF-8 (with Excel BOM) CSV file containing every requested user & subscription field.
 */
export function exportUsersToCSV(users: PaginatedUserRow[], filenamePrefix = 'zonal-edge-users') {
  const headers = [
    'S.No',
    'Name',
    'Mobile',
    'Email',
    'Password',
    'Role',
    'Access Status',
    'Created Date',
    'Created Time (IST)',
    'Plan',
    'Plan Status',
    'Start Date',
    'Expiry Date',
    'Days Remaining',
  ]

  const lines: string[] = [headers.map(escapeCsvCell).join(',')]

  users.forEach((u, idx) => {
    const row = [
      idx + 1,
      u.full_name || '',
      u.phone || '—',
      u.email || '',
      u.password_record || '—',
      u.role || 'user',
      (u.status || 'pending').toUpperCase(),
      u.created_date || formatISTDate(u.created_at),
      u.created_time || '—',
      u.plan_name || 'No Plan',
      (u.plan_status || 'none').toUpperCase(),
      u.plan_start ? formatISTDate(u.plan_start) : '—',
      u.plan_expires ? formatISTDate(u.plan_expires) : '—',
      u.plan_expires ? String(u.plan_days) : '0',
    ]
    lines.push(row.map(escapeCsvCell).join(','))
  })

  // Prepend UTF-8 BOM so Microsoft Excel & Google Sheets parse characters properly
  const csvContent = '\uFEFF' + lines.join('\r\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  triggerBlobDownload(blob, `${filenamePrefix}-${todayStamp()}.csv`)
}

// ---------------------------------------------------------------------------
// Zero-dependency binary Landscape A4 PDF Report Generator
// Works directly on Android mobile WebViews, iOS Safari, and Desktop browsers
// without window.open() or popup-blocker failures.
// ---------------------------------------------------------------------------

function pdfSanitize(input: unknown): string {
  // Replace rupee symbol and common unicode punctuation with clean WinAnsi-safe ASCII
  const raw = String(input ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, '')
  return raw.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function truncateText(str: string, maxChars: number): string {
  const clean = String(str ?? '').trim()
  if (clean.length <= maxChars) return clean
  return clean.slice(0, Math.max(1, maxChars - 2)) + '..'
}

export function exportUsersToPDF(users: PaginatedUserRow[], filenamePrefix = 'zonal-edge-users') {
  // Landscape A4 in PDF points: 841.89 x 595.28
  const W = 842
  const H = 595
  const marginX = 24
  const tableWidth = W - marginX * 2 // 794pt

  const cols: Array<{ title: string; width: number; maxChars: number }> = [
    { title: '#', width: 24, maxChars: 4 },
    { title: 'Name', width: 92, maxChars: 17 },
    { title: 'Mobile', width: 76, maxChars: 14 },
    { title: 'Email', width: 142, maxChars: 27 },
    { title: 'Password', width: 82, maxChars: 15 },
    { title: 'Created Date', width: 72, maxChars: 12 },
    { title: 'Time (IST)', width: 64, maxChars: 11 },
    { title: 'Plan', width: 102, maxChars: 19 },
    { title: 'Expiry Date', width: 78, maxChars: 13 },
    { title: 'Status', width: 62, maxChars: 10 },
  ]

  const rowsPerPage = 20
  const rowHeight = 20
  const totalPages = Math.max(1, Math.ceil(users.length / rowsPerPage))

  const activeCount = users.filter((u) => u.status === 'active').length
  const paidCount = users.filter((u) => u.plan_status === 'active').length
  const pendingCount = users.filter((u) => u.status === 'pending').length
  const generatedIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })

  const pageStreams: string[] = []

  for (let p = 0; p < totalPages; p++) {
    const slice = users.slice(p * rowsPerPage, (p + 1) * rowsPerPage)
    const ops: string[] = []

    // Top dark institutional header bar
    ops.push('0.067 0.086 0.125 rg')
    ops.push(`0 ${H - 64} ${W} 64 re f`)

    // Indigo accent line
    ops.push('0.388 0.400 0.945 rg')
    ops.push(`0 ${H - 66} ${W} 2 re f`)

    // Title text
    ops.push('1 1 1 rg')
    ops.push(`BT /F2 15 Tf ${marginX} ${H - 28} Td (ZONAL EDGE - USER & SUBSCRIBER DATABASE) Tj ET`)
    ops.push('0.72 0.78 0.86 rg')
    ops.push(
      `BT /F1 8.5 Tf ${marginX} ${H - 46} Td (${pdfSanitize(
        `Generated: ${generatedIst} IST   |   Total Users: ${users.length}   |   Active: ${activeCount}   |   Paid Plans: ${paidCount}   |   Pending: ${pendingCount}`
      )}) Tj ET`
    )
    ops.push(
      `BT /F1 8.5 Tf ${W - marginX - 70} ${H - 28} Td (${pdfSanitize(
        `Page ${p + 1} of ${totalPages}`
      )}) Tj ET`
    )

    // Table header bar
    const headerTop = H - 84
    const headerH = 22
    ops.push('0.102 0.125 0.208 rg')
    ops.push(`${marginX} ${headerTop - headerH} ${tableWidth} ${headerH} re f`)

    ops.push('1 1 1 rg')
    let curX = marginX
    for (const col of cols) {
      ops.push(
        `BT /F2 8 Tf ${curX + 4} ${headerTop - 14} Td (${pdfSanitize(col.title)}) Tj ET`
      )
      curX += col.width
    }

    // Rows
    let curTop = headerTop - headerH
    if (slice.length === 0) {
      ops.push('0.4 0.45 0.55 rg')
      ops.push(
        `BT /F1 10 Tf ${marginX + 12} ${curTop - 24} Td (No user records available.) Tj ET`
      )
    } else {
      slice.forEach((u, i) => {
        const globalIdx = p * rowsPerPage + i + 1
        const rowBottom = curTop - rowHeight

        // Zebra background
        if (i % 2 === 0) {
          ops.push('0.965 0.973 0.988 rg')
        } else {
          ops.push('1 1 1 rg')
        }
        ops.push(`${marginX} ${rowBottom} ${tableWidth} ${rowHeight} re f`)

        // Subtle row divider
        ops.push('0.86 0.89 0.93 RG 0.5 w')
        ops.push(`${marginX} ${rowBottom} m ${marginX + tableWidth} ${rowBottom} l S`)

        const expiryStr = u.plan_expires
          ? `${formatISTDate(u.plan_expires)}${u.plan_days > 0 ? ` (${u.plan_days}d)` : ''}`
          : '-'

        const values = [
          String(globalIdx),
          truncateText(u.full_name || '-', cols[1].maxChars),
          truncateText(u.phone || '-', cols[2].maxChars),
          truncateText(u.email || '-', cols[3].maxChars),
          truncateText(u.password_record || '-', cols[4].maxChars),
          truncateText(u.created_date || formatISTDate(u.created_at), cols[5].maxChars),
          truncateText(u.created_time || '-', cols[6].maxChars),
          truncateText(u.plan_name || 'No Plan', cols[7].maxChars),
          truncateText(expiryStr, cols[8].maxChars),
          truncateText((u.status || 'pending').toUpperCase(), cols[9].maxChars),
        ]

        let x = marginX
        values.forEach((val, cIdx) => {
          if (cIdx === 9) {
            if (u.status === 'active') ops.push('0.06 0.52 0.24 rg')
            else if (u.status === 'pending') ops.push('0.72 0.42 0.04 rg')
            else ops.push('0.75 0.14 0.18 rg')
          } else {
            ops.push('0.10 0.14 0.22 rg')
          }
          const font = cIdx === 1 || cIdx === 9 ? '/F2' : '/F1'
          ops.push(`BT ${font} 7.6 Tf ${x + 4} ${rowBottom + 6} Td (${pdfSanitize(val)}) Tj ET`)
          x += cols[cIdx].width
        })

        curTop = rowBottom
      })
    }

    // Outer table border
    const totalTableH = headerH + Math.max(1, slice.length) * rowHeight
    ops.push('0.75 0.80 0.88 RG 0.75 w')
    ops.push(`${marginX} ${headerTop - totalTableH} ${tableWidth} ${totalTableH} re S`)

    // Footer
    ops.push('0.45 0.50 0.58 rg')
    ops.push(
      `BT /F1 7.5 Tf ${marginX} 16 Td (Confidential - Zonal Edge Super Admin Export) Tj ET`
    )

    pageStreams.push(ops.join('\n'))
  }

  // Assemble PDF 1.4 objects
  // 1: Catalog, 2: Pages, 3: Helvetica (/F1), 4: Helvetica-Bold (/F2)
  // For each page i: pageObjId = 5 + i*2, contentObjId = 6 + i*2
  const objects: string[] = []
  const pageKids: string[] = []

  for (let i = 0; i < pageStreams.length; i++) {
    pageKids.push(`${5 + i * 2} 0 R`)
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj')
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [ ${pageKids.join(' ')} ] /Count ${pageStreams.length} >>\nendobj`
  )
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj')
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj')

  for (let i = 0; i < pageStreams.length; i++) {
    const pageId = 5 + i * 2
    const contentId = 6 + i * 2
    const stream = pageStreams[i]
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`
    )
    objects.push(
      `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`
    )
  }

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(pdf.length)
    pdf += obj + '\n'
  }
  const xrefStart = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += '0000000000 65535 f \n'
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`

  const blob = new Blob([pdf], { type: 'application/pdf' })
  triggerBlobDownload(blob, `${filenamePrefix}-${todayStamp()}.pdf`)
}
