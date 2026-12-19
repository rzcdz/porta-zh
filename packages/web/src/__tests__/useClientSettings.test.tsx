import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useClientSettings } from "../hooks/useClientSettings";

describe("useClientSettings", () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("restores the selected target engine after a reload", () => {
    const first = renderHook(() => useClientSettings());

    act(() => {
      first.result.current.updateSettings({ targetApp: "antigravity-ide" });
    });
    first.unmount();

    const reloaded = renderHook(() => useClientSettings());

    expect(reloaded.result.current.settings.targetApp).toBe("antigravity-ide");
  });

  it("defaults defaultModel to null and clears stale MODEL_PLACEHOLDER_M36", () => {
    const initial = renderHook(() => useClientSettings());
    expect(initial.result.current.settings.defaultModel).toBeNull();
    initial.unmount();

    localStorage.setItem(
      "porta:settings",
      JSON.stringify({ defaultModel: "MODEL_PLACEHOLDER_M36" }),
    );
    const migrated = renderHook(() => useClientSettings());
    expect(migrated.result.current.settings.defaultModel).toBeNull();
  });

  it("defaults theme to dark, applies data-theme on switch, and persists across reload", () => {
    const first = renderHook(() => useClientSettings());
    expect(first.result.current.settings.theme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      first.result.current.updateSettings({ theme: "light" });
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    first.unmount();

    const reloaded = renderHook(() => useClientSettings());
    expect(reloaded.result.current.settings.theme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
