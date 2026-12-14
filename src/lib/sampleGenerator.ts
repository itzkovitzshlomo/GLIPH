/**
 * Generates a synthetic blurry, low-resolution, noisy typography specimen image
 * so users can immediately test the de-blurring, de-bumping, and multi-format font compiler.
 */
export function generateBlurrySampleSpecimen(mode: 'hebrew' | 'latin' = 'hebrew'): {
  dataUrl: string;
  chars: string[];
} {
  const chars =
    mode === 'hebrew'
      ? ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ', 'ק', 'ר', 'ש', 'ת']
      : ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'K', 'L', 'M', 'N', 'O', 'P', 'R', 'S', 'T', 'X'];

  // Deliberately draw at low resolution first to introduce realistic blur & jaggedness
  const smallW = 540;
  const smallH = 270;
  const lowCanvas = document.createElement('canvas');
  lowCanvas.width = smallW;
  lowCanvas.height = smallH;
  const ctx = lowCanvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // Uneven warm-gray paper background gradient
  const grad = ctx.createLinearGradient(0, 0, smallW, smallH);
  grad.addColorStop(0, '#ebe9e4');
  grad.addColorStop(0.5, '#f4f3ef');
  grad.addColorStop(1, '#dedbd4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, smallW, smallH);

  // Draw letters with slight blur and imperfect contrast on a real alphabetic baseline
  ctx.save();
  ctx.filter = 'blur(1.05px)';
  ctx.fillStyle = '#232327';
  ctx.font = 'bold 44px "Heebo", "Frank Ruhl Libre", "Arial", sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';

  const cols = mode === 'hebrew' ? 8 : 6;
  const cellW = (smallW - 56) / cols;
  const rows = Math.ceil(chars.length / cols);
  const cellH = (smallH - 44) / rows;

  chars.forEach((ch, idx) => {
    const row = Math.floor(idx / cols);
    const colInRow = idx % cols;
    const col = mode === 'hebrew' ? cols - 1 - colInRow : colInRow;
    const cx = 28 + col * cellW + cellW / 2;
    const baselineY = 24 + row * cellH + cellH * 0.72;
    ctx.fillText(ch, cx, baselineY);
  });
  ctx.restore();

  // Add realistic camera sensor noise + compression speckles
  const imgData = ctx.getImageData(0, 0, smallW, smallH);
  const data = imgData.data;
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < data.length; i += 4) {
    const noise = (nextRand() - 0.5) * 32;
    data[i] = Math.min(255, Math.max(0, data[i] + noise));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
  }
  ctx.putImageData(imgData, 0, 0);

  return {
    dataUrl: lowCanvas.toDataURL('image/jpeg', 0.62),
    chars,
  };
}
