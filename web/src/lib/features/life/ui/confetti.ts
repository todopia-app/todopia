const COLOURS = ['#4f8060', '#e29a80', '#f2b53a', '#8f8fd0', '#d8708f', '#7fb58a', '#6aaadd'];
const PIECES = 230;

interface Piece {
  x: number;
  y: number;
  speedX: number;
  speedY: number;
  turn: number;
  turning: number;
  size: number;
  colour: string;
  isRound: boolean;
}

function throwPieces(width: number, height: number): Piece[] {
  return Array.from({ length: PIECES }, (_, i) => {
    const fromLeft = i % 2 === 1;
    const angle = fromLeft ? -0.35 - Math.random() * 1.05 : Math.PI + 0.35 + Math.random() * 1.05;
    const speed = 9 + Math.random() * 17;
    return {
      x: fromLeft ? -10 : width + 10,
      y: height * 0.82,
      speedX: Math.cos(angle) * speed,
      speedY: Math.sin(angle) * speed * 1.15,
      turn: Math.random() * 6,
      turning: (Math.random() - 0.5) * 0.3,
      size: 4 + Math.random() * 6,
      colour: COLOURS[i % COLOURS.length]!,
      isRound: i % 3 !== 0
    };
  });
}

/** Two handfuls of confetti from the sides, drawn until the last piece has fallen. Returns how to stop it. */
export function confetti(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext('2d');
  if (!context || matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};

  const sharpness = devicePixelRatio || 1;
  const width = innerWidth;
  const height = innerHeight;
  canvas.width = width * sharpness;
  canvas.height = height * sharpness;
  context.scale(sharpness, sharpness);
  const pieces = throwPieces(width, height);

  let frame = 0;
  const draw = () => {
    context.clearRect(0, 0, width, height);
    for (const piece of pieces) {
      fall(piece);
      paint(context, piece);
    }
    if (pieces.some((piece) => piece.y < height + 20)) frame = requestAnimationFrame(draw);
  };
  draw();
  return () => cancelAnimationFrame(frame);
}

function fall(piece: Piece): void {
  piece.speedY = (piece.speedY + 0.27) * 0.985;
  piece.speedX *= 0.985;
  piece.x += piece.speedX + Math.sin(piece.turn) * 0.7;
  piece.y += piece.speedY;
  piece.turn += piece.turning;
}

function paint(context: CanvasRenderingContext2D, { x, y, turn, size, colour, isRound }: Piece): void {
  context.save();
  context.translate(x, y);
  context.rotate(turn);
  context.scale(1, Math.abs(Math.cos(turn * 1.7)) * 0.8 + 0.2);
  context.fillStyle = colour;
  context.beginPath();
  if (isRound) context.ellipse(0, 0, size, size * 0.55, 0, 0, 7);
  else context.rect(-size / 2, -size / 2, size, size);
  context.fill();
  context.restore();
}
