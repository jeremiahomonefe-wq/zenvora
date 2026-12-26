// Draws a receipt as an image so it can be sent on WhatsApp or saved.
export async function shareReceipt(title: string, rows: [string, string][], reference: string) {
  const c = document.createElement('canvas'); c.width = 720; c.height = 300 + rows.length * 72;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#08201d'; g.fillRect(0, 0, c.width, 150);
  g.fillStyle = '#fff'; g.font = 'bold 44px system-ui'; g.fillText('Zenvora', 48, 70); g.font = '28px system-ui'; g.fillText(title, 48, 116);
  rows.forEach(([k, v], i) => { const y = 220 + i * 72; g.textAlign = 'left'; g.fillStyle = '#777'; g.font = '26px system-ui'; g.fillText(k, 48, y);
    g.textAlign = 'right'; g.fillStyle = '#111'; g.font = 'bold 28px system-ui'; g.fillText(v, 672, y, 440); g.fillStyle = '#eee'; g.fillRect(48, y + 24, 624, 2); });
  g.textAlign = 'center'; g.fillStyle = '#999'; g.font = '22px system-ui'; g.fillText('Check this reference in the Zenvora app', 360, c.height - 40);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
  const file = new File([blob], `zenvora-${reference}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
}
