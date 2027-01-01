<script lang="ts">
  /** What is left of a Doric temple, its steps on 0,0: ten columns under a beam that broke off, two that stand alone. */
  const COLUMNS = [-46, -36, -26, -16, -6, 4, 14, 24];
  const ALONE = [40, 52];
  const column = (x: number, high: number) => `M${x - 2.5} -4L${x - 1.9} ${-high}H${x + 1.9}L${x + 2.5} -4ZM${x - 3.3} ${-high - 2.2}H${x + 3.3}V${-high}H${x - 3.3}Z`;
  const lit = (x: number, high: number) => `M${x - 2.5} -4L${x - 1.9} ${-high}H${x - 0.3}L${x - 0.2} -4Z`;
  const high = (x: number) => (x === 52 ? 21 : 32);
  const ALL = [...COLUMNS, ...ALONE];
</script>

<path d="M-58 0V-1.6H-55V-3H-52V-4.4H58V-3H61V-1.6H64V0Z" fill="var(--marble)" />
<path d="M8 0V-4.4H58V-3H61V-1.6H64V0Z" fill="var(--marbleD)" opacity=".5" />
<path d={ALL.map((x) => column(x, high(x))).join("")} fill="var(--marbleD)" />
<path d={ALL.map((x) => lit(x, high(x))).join("")} fill="var(--marble)" />
<path d="M-51 -34.4H29L27 -37H31L28 -41.6H22L20 -44H-51Z" fill="var(--marbleD)" />
<path d="M-51 -44H20L22 -41.6H-51ZM-51 -34.4H-49V-41H-51Z" fill="var(--marble)" />
<path d="M34 0l2 -5h7l3 5ZM70 0l1 -4l6 -1l3 5Z" fill="var(--marbleD)" />
