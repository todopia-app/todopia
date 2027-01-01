/** The menu's own icons. `body` is filled, `cut` is a line cut into it, `hole` a shape cut into it, `line` a stroke around it. */
export interface NavDrawing {
  body?: string;
  cut?: string;
  hole?: string;
  line?: string;
}

const circle = (x: number, y: number, r: number): string => `M${x + r} ${y}a${r} ${r} 0 1 1 ${-2 * r} 0 ${r} ${r} 0 0 1 ${2 * r} 0z`;

/** A soft gear: a circle whose edge waves seven times. */
function gear(): string {
  const points = Array.from({ length: 85 }, (_, i) => {
    const angle = (i / 84) * Math.PI * 2;
    const radius = 8.5 + 1.15 * Math.cos(angle * 7);
    return `${(12 + radius * Math.sin(angle)).toFixed(2)} ${(12 - radius * Math.cos(angle)).toFixed(2)}`;
  });
  return `M${points.join('L')}Z`;
}

export const NAV_ICONS = {
  today: {
    body: 'M4 11.2a2.6 2.6 0 0 1 1-2l5.4-4.3a2.6 2.6 0 0 1 3.2 0L19 9.2a2.6 2.6 0 0 1 1 2V17a3.2 3.2 0 0 1-3.2 3.2H7.2A3.2 3.2 0 0 1 4 17z',
    hole: 'M9.4 21.5v-4.2a2.6 2.6 0 0 1 5.2 0v4.2z'
  },
  calendar: {
    body: 'M8.5 4.5h7a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5z',
    cut: 'M4 10.5h16',
    line: 'M8.3 2.7v3M15.7 2.7v3'
  },
  goals: {
    body: 'M6 5c2.5-1.4 4.7-1.2 6.5-.2 1.9 1 3.6 1.1 5.6.3 .7-.3 1.4.2 1.4.9v7c0 .5-.3.9-.7 1.1-2.2 1-4.2.9-6.3-.2-1.9-1-4-1.2-6.5.2z',
    line: 'M6 3.5V20.8'
  },
  journal: {
    body: 'M14.6 4.7a3.33 3.33 0 0 1 4.7 4.7L9.4 19.3l-4.5 1.1c-.8.2-1.5-.5-1.3-1.3l1.1-4.5z'
  },
  library: {
    body: 'M12 7.2c-1.9-1.6-4.2-2.2-6.6-2.2A2.4 2.4 0 0 0 3 7.4v8.4a2.4 2.4 0 0 0 2.4 2.4c2.5 0 4.7.6 6.6 2.2 1.9-1.6 4.1-2.2 6.6-2.2a2.4 2.4 0 0 0 2.4-2.4V7.4A2.4 2.4 0 0 0 18.6 5c-2.4 0-4.7.6-6.6 2.2z',
    cut: 'M12 7.5v12.5'
  },
  money: {
    line: 'M16.9 8.6C16.3 6.7 14.5 5.7 12 5.7c-2.8 0-4.8 1.2-4.8 3.2 0 4.2 9.8 2 9.8 6.3 0 2-2.1 3.2-5 3.2-2.7 0-4.7-1.1-5.2-3.1M12 2.8v2.7M12 18.6v2.6'
  },
  vision: {
    body: 'M8.9 3.3h6.2c1.5 0 2.2 1.5 1.3 2.7l-.6.8v3c1.9.9 3 2.3 3 4 0 1-.7 1.6-1.6 1.6H6.8c-.9 0-1.6-.6-1.6-1.6 0-1.7 1.1-3.1 3-4v-3L7.6 6c-.9-1.2-.2-2.7 1.3-2.7z',
    line: 'M12 16v5'
  },
  notes: {
    body: 'M8.5 3.5h7a5 5 0 0 1 5 5v5.2l-6.8 6.8H8.5a5 5 0 0 1-5-5v-7a5 5 0 0 1 5-5z',
    cut: 'M20 13.7h-2.8a3.5 3.5 0 0 0-3.5 3.5V20'
  },
  reset: {
    body: 'M8 4.8h8a3.5 3.5 0 0 1 3.5 3.5v8.9a3.5 3.5 0 0 1-3.5 3.5H8a3.5 3.5 0 0 1-3.5-3.5V8.3A3.5 3.5 0 0 1 8 4.8z',
    cut: 'M8.5 13.2l2.5 2.5 4.6-5',
    line: 'M10 3.2h4'
  },
  areas: { body: circle(12, 7, 3.6) + circle(6.7, 16.3, 3.6) + circle(17.3, 16.3, 3.6) },
  settings: { body: gear(), hole: circle(12, 12, 2.6) },
  trophies: {
    body: 'M7 3.5h10v5.2a5 5 0 0 1-10 0z',
    line: 'M7 5.2H4.4c0 3 1 4.6 3 5M17 5.2h2.6c0 3-1 4.6-3 5M12 14v3.4M8.4 20.3h7.2'
  }
} satisfies Record<string, NavDrawing>;

export type NavIconName = keyof typeof NAV_ICONS;
