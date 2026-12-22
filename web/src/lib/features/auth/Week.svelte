<script lang="ts">
  // The way from the form to the landing: two days of a calendar under it, drawn as the app draws them. A picture, not
  // the app's cards: the calendar is a feature of its own and far larger than this chunk.
  import { Checkbox } from "../../ui";
  import { unsplashCredit } from "../../model/cover-credit";

  let {
    href,
    surfed,
    spare,
  }: {
    /** The landing, with the visit's attribution. */
    href: string;
    /** The visitor has ridden the game beside the form: the first task is done. */
    surfed: boolean;
    /** Rows of the form above that are free: its cards grow by them. */
    spare: number;
  } = $props();

  const now = new Date();
  const dayAt = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const WEATHER = ["24°", "26°"];
  // The same hours on both days, so the cards stand in rows.
  const DAYS = [
    [
      {
        title: "Learn to surf",
        time: "10:00–11:30",
        photo: "https://images.unsplash.com/photo-1502933691298-84fc14542831?ixid=M3wxMTM3NDMwfDB8MXxzZWFyY2h8MjZ8fHN1cmZpbmd8ZW58MXwwfHx8MTc5Nzk2NzY4Nnww&ixlib=rb-4.1.0",
        color: "#c0d9d9",
        x: "50%",
        y: "60%",
        authorName: "Joseph Greve",
        authorUsername: "lime517",
      },
      {
        title: "Call Mom",
        time: "18:00–19:00",
        photo: "https://images.unsplash.com/photo-1622925674209-4132e4333ade?ixid=M3wxMTM3NDMwfDB8MXxzZWFyY2h8M3x8bW90aGVyJTIwYW5kJTIwZGF1Z2h0ZXIlMjBsYXVnaGluZ3xlbnwxfDB8fHwxNzk3OTY3OTk2fDA&ixlib=rb-4.1.0",
        color: "#0c2626",
        x: "50%",
        y: "35%",
        authorName: "Jametlene Reskp",
        authorUsername: "reskp",
      },
    ],
    [
      {
        title: "Buy a board",
        time: "10:00–11:30",
        photo: "https://images.unsplash.com/photo-1743779035871-9653b8c58c24?ixid=M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8c3VyZiUyMHZhbiUyMGJvYXJkc3xlbnwxfDB8fHwxNzk3OTY3OTk2fDA&ixlib=rb-4.1.0",
        color: "#d9d9d9",
        x: "50%",
        y: "60%",
        authorName: "Amanda Vick",
        authorUsername: "gnarlyninetyfour",
      },
      {
        title: "Beach with friends",
        time: "18:00–21:00",
        photo: "https://images.unsplash.com/photo-1619537903549-0981d6bca911?ixid=M3wxMTM3NDMwfDB8MXxzZWFyY2h8N3x8YmVhY2glMjBib25maXJlJTIwZnJpZW5kc3xlbnwxfDB8fHwxNzk3OTY3OTk2fDA&ixlib=rb-4.1.0",
        color: "#f3f3f3",
        x: "50%",
        y: "70%",
        authorName: "Ball Park Brand",
        authorUsername: "ballparkbrand",
      },
    ],
  ];
  /** By rows, top first: a low window shows only the first row. */
  const credits = [0, 1].map((row) => DAYS.map((tasks) => unsplashCredit(tasks[row]!)));
</script>

<div class="below">
  <a class="way" {href}>
    <span class="invite">See how it works <span class="arrow">→</span></span>
    <div class="week" style:--spare={spare} inert aria-hidden="true">
      {#each DAYS as tasks, d (d)}
        {@const date = dayAt(d)}
        <div class="day">
          <div class="date" class:today={d === 0}>{date.toLocaleDateString("en-GB", { weekday: "short" })} <span>{date.getDate()}</span>
            <i class="sky">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round">
                <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none" />
                <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>{WEATHER[d]}
            </i>
          </div>
          {#each tasks as t, i (t.title)}
            {@const done = surfed && d === 0 && i === 0}
            <div
              class="card"
              class:done
              style:--cover-img='url("{t.photo}&w=480&q=60&auto=format")'
              style:--cover-color={t.color}
              style:--cover-x={t.x}
              style:--cover-y={t.y}
            >
              <span class="check"><Checkbox checked={done} flash={done} tabindex={-1} label={t.title} onchange={() => {}} /></span>
              <span class="title">{t.title}</span>
              <span class="time">{t.time}</span>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  </a>
  <!-- Unsplash asks for the photographers and itself, linked (`cover-credit.ts`). -->
  <p class="credits">
    {#each credits as row, r (r)}
      <span class="row">{r ? ", " : ""}{#each row as c, i (c.name)}{i ? ", " : ""}<a href={c.profile} target="_blank" rel="noreferrer">{c.name}</a>{/each}</span>
    {/each}
    / <a href={credits[0]![0]!.unsplash} target="_blank" rel="noreferrer">Unsplash</a>
  </p>
</div>

<style>
  .below {
    --rise: cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .way {
    display: block;
    border-radius: 0.375rem;
  }
  .invite {
    display: block;
    margin-bottom: 0.625rem;
    font-size: 0.875rem;
    font-weight: 500;
  }
  .arrow {
    display: inline-block;
    transition: transform 300ms var(--rise);
  }
  .credits {
    margin: 0.5rem 0 0;
    color: color-mix(in oklch, var(--muted-foreground) 45%, transparent);
    font-size: 0.5625rem;
    line-height: 1.35;
    white-space: nowrap;
  }
  .credits a:hover {
    color: var(--foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .way:hover .arrow {
      transform: translateX(0.25rem);
    }
    .way:hover .week {
      transform: translateY(-0.25rem);
    }
  }

  /* Two days of the calendar, its date line and cards with a cover as `calendar/Card.svelte` draws them. */
  .week {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.1875rem;
    transition: transform 500ms var(--rise);
  }
  .day {
    display: grid;
    gap: 0.1875rem;
    min-width: 0;
  }
  .date {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    height: 1.75rem;
    padding-left: 0.4375rem;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .date span {
    display: inline-grid;
    place-items: center;
    box-sizing: border-box;
    min-width: 1.375rem;
    height: 1.25rem;
    padding: 0 0.25rem;
    border-radius: min(0.375rem, var(--radius-control));
    color: color-mix(in oklch, var(--foreground) 88%, transparent);
    font-weight: 500;
    font-variant-numeric: tabular-nums lining-nums;
    letter-spacing: -0.01em;
    line-height: 1;
  }
  .date.today span {
    background: var(--brand);
    color: var(--brand-foreground);
    font-weight: 600;
  }
  .sky {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-left: auto;
    padding-right: 0.375rem;
    font-size: var(--text-11);
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }
  .card {
    --input: rgb(0 0 0 / 0.14);
    --tone: rgb(255 255 255 / 0.34);
    --primary: #fff;
    --primary-foreground: oklch(0.235 0.004 75);
    position: relative;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: calc(4.875rem + var(--spare) * (var(--control) + 0.625rem) / 2);
    padding: 0.3125rem 0.25rem 0 1.6875rem;
    overflow: hidden;
    border-radius: min(0.375rem, var(--radius-card));
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))) 0 0 / auto no-repeat,
      linear-gradient(color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.6)) 0, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.56)) 20px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.36)) 38px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.1)) 96px, transparent 100%) 0 0 / auto no-repeat,
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    color: #fff;
    font-size: var(--text-13);
    line-height: 1.125rem;
    letter-spacing: -0.006em;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.35);
    transition: opacity 400ms ease;
  }
  .card.done {
    opacity: 0.55;
  }
  .title {
    overflow: hidden;
    font-weight: var(--weight-title);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .time {
    margin-top: 0.125rem;
    color: rgb(255 255 255 / 0.86);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    line-height: 0.875rem;
    opacity: 0.82;
  }
  .check {
    position: absolute;
    top: 0.4375rem;
    left: 0.4375rem;
    display: flex;
  }
  .check :global(.check) {
    width: 0.875rem;
    height: 0.875rem;
    border-radius: calc(var(--radius-check) * 0.75);
  }
  /* A low window keeps the form whole and one row of the cards. */
  @media (max-height: 47rem) {
    .invite {
      margin-bottom: 0.25rem;
    }
    .card {
      height: calc(4.875rem + var(--spare) * (var(--control) + 0.625rem));
    }
    .card ~ .card,
    .row ~ .row {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .arrow,
    .week,
    .card {
      transition: none;
    }
  }
</style>
