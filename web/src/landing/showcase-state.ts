// The self-host quick start, as `selfhost/README.md` gives it (`showcase.ts` copies it).

export const DOCKER_SELFHOST_CMD = [
  "git clone https://github.com/todopia-app/todopia.git",
  "cd todopia/selfhost",
  "docker compose pull",
  "docker compose up -d",
].join("\n");
