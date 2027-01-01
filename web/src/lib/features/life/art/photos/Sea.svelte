<script lang="ts">
  const uid = $props.id();
</script>

<svg aria-hidden="true" viewBox="0 0 240 300" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="{uid}-a1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#a9d3df" stop-opacity="1" />
      <stop offset="0.6" stop-color="#e6efe2" stop-opacity="1" />
      <stop offset="1" stop-color="#fdecd2" stop-opacity="1" />
    </linearGradient>
    <linearGradient id="{uid}-a2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#cfe6e2" stop-opacity="1" />
      <stop offset="0.35" stop-color="#86bfc6" stop-opacity="1" />
      <stop offset="1" stop-color="#5a9fb0" stop-opacity="1" />
    </linearGradient>
    <linearGradient id="{uid}-a3" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fbe9cd" stop-opacity="1" />
      <stop offset="1" stop-color="#efcfa3" stop-opacity="1" />
    </linearGradient>
    <radialGradient id="{uid}-a4">
      <stop offset="0" stop-color="#fff8e2" stop-opacity="1" />
      <stop offset="0.3" stop-color="#fff4d8" stop-opacity="0.7" />
      <stop offset="1" stop-color="#fff4d8" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="240" height="300" fill="url(#{uid}-a1)" />
  <circle cx="164" cy="74" r="86" fill="url(#{uid}-a4)" />
  <circle cx="164" cy="74" r="19" fill="#fffaf0" />
  <path d="M0 128Q40 120 84 126T170 124L240 128V134H0Z" fill="#a5c6cd" opacity=".7" />
  <rect y="131" width="240" height="120" fill="url(#{uid}-a2)" />
  <path d="M136 134h56M144 141h42M150 149h34M146 158h22M160 168h26" stroke="#fffaf0" stroke-width="2.2" stroke-linecap="round" opacity=".75" />
  <g>
    <path d="M70 150V108C82 118 90 134 92 150Z" fill="#fffdf8" />
    <path d="M67 150V116C58 126 53 138 51 150Z" fill="#f3dcc6" />
    <path d="M46 153H97C93 162 86 165 78 165H62C54 165 49 161 46 153Z" fill="#c9705a" />
    <path d="M50 169h44" stroke="#fff" stroke-width="1.6" opacity=".5" />
  </g>
  <path d="M0 214Q60 204 118 216T240 210V240H0Z" fill="#fff" opacity=".5" />
  <path d="M0 221Q66 210 126 224T240 217V300H0Z" fill="url(#{uid}-a3)" />
  <path d="M0 254Q50 224 112 252T190 300H0Z" fill="#f0d3aa" />
  <path d="M150 300Q190 246 240 240V300Z" fill="#e9c593" />
  <g fill="none" stroke-linecap="round" stroke-width="2.6">
    <path d="M24 262Q21.3 236.8 10.5 220" stroke="#7d9670" />
    <path d="M32 262Q31.4 229.6 29 208" stroke="#93a878" />
    <path d="M40 262Q42.1 234.4 50.5 216" stroke="#7d9670" />
    <path d="M48 264Q52.5 243.6 70.5 230" stroke="#93a878" />
    <path d="M206 262Q202.1 238 186.5 222" stroke="#7d9670" />
    <path d="M214 260Q212.8 227.6 208 206" stroke="#93a878" />
    <path d="M222 260Q223.5 231.2 229.5 212" stroke="#7d9670" />
    <path d="M230 262Q233.9 240.4 249.5 226" stroke="#93a878" />
  </g>
</svg>
