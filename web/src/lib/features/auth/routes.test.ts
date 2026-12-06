import { describe, expect, it, vi } from "vitest";
import { followLink, planOf, planSearch, routeOf, withoutError } from "./routes";

describe("routeOf", () => {
  it("maps the three auth routes, with or without a trailing slash", () => {
    expect(routeOf("/app/signin")).toBe("signin");
    expect(routeOf("/app/signup")).toBe("signup");
    expect(routeOf("/app/signup/")).toBe("signup");
    expect(routeOf("/app/reset")).toBe("reset");
  });
  it("shows sign-in for /app and anything else", () => {
    expect(routeOf("/app")).toBe("signin");
    expect(routeOf("/app/")).toBe("signin");
    expect(routeOf("/app/calendar")).toBe("signin");
  });
});

describe("followLink", () => {
  const click = (o: Partial<MouseEvent> = {}) => {
    const e = { button: 0, defaultPrevented: false, preventDefault: vi.fn(), ...o } as unknown as MouseEvent;
    const go = vi.fn();
    followLink(e, go);
    return { e, go };
  };

  it("navigates in place on a plain primary click", () => {
    const { e, go } = click();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }])(
    "leaves %o to the browser",
    (o) => {
      const { e, go } = click(o);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(go).not.toHaveBeenCalled();
    },
  );
});

describe("the landing's plan (billing spec §5.5)", () => {
  it("keeps only ?plan= for another auth path", () => {
    expect(planSearch("?plan=lifetime&error=x")).toBe("?plan=lifetime");
    expect(planSearch("?error=x")).toBe("");
    expect(planSearch("")).toBe("");
  });
  it("drops only the OAuth error after showing it", () => {
    expect(withoutError("?error=oauth_denied&plan=lifetime")).toBe("?plan=lifetime");
    expect(withoutError("?error=oauth_denied")).toBe("");
    expect(withoutError("")).toBe("");
  });
  it("reads the raw plan for the OAuth start", () => {
    expect(planOf("?plan=pro-yearly")).toBe("pro-yearly");
    expect(planOf("?plan=")).toBeUndefined();
    expect(planOf("")).toBeUndefined();
  });
});
