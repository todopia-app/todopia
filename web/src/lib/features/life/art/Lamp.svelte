<script lang="ts">
  const id = $props.id();
</script>

<svg aria-hidden="true" class="lampy" width="112" viewBox="0 0 140 170">
  <defs>
    <radialGradient id="{id}-glow">
      <stop offset=".7" stop-color="#ffdf9b" />
      <stop offset="1" stop-color="#ffdf9b" stop-opacity="0" />
    </radialGradient>
  </defs>
  <ellipse class="cglow" cx="70" cy="66" rx="87" ry="79" fill="url(#{id}-glow)" />
  <path d="M66 84H74V150H66Z" fill="#d9b679" />
  <ellipse cx="70" cy="160" rx="32" ry="10" fill="#d9b679" />
  <path d="M40 22H100L122 88H18Z" fill="#fff1d6" />
  <path d="M40 22H100L103 31H37Z" fill="#f2c98f" />
  <path d="M21 79H119L122 88H18Z" fill="#f2c98f" />
</svg>
