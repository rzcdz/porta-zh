import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { QuotaCapsule } from "../components/QuotaCapsule";
import { api } from "../api/client";
import type { QuotaResponse } from "../types";

vi.mock("../api/client", () => ({
  api: {
    quota: vi.fn(),
  },
}));

const initialQuota: QuotaResponse = {
  planName: "Google AI Pro",
  availableCredits: [{ creditType: "GOOGLE_ONE_AI", creditAmount: "120" }],
  groups: [
    {
      displayName: "Gemini Models",
      buckets: [
        {
          bucketId: "gemini-weekly",
          displayName: "Weekly Limit Remaining",
          window: "weekly",
          remainingFraction: 0.52,
          resetTime: "2026-12-25T01:29:28Z",
        },
        {
          bucketId: "gemini-5h",
          displayName: "Five Hour Limit Remaining",
          window: "5h",
          remainingFraction: 0.72,
          resetTime: "2026-12-19T08:30:36Z",
        },
      ],
    },
    {
      displayName: "Claude and GPT models",
      buckets: [
        {
          bucketId: "3p-weekly",
          displayName: "Weekly Limit Remaining",
          window: "weekly",
          remainingFraction: 0.5,
          resetTime: "2026-12-25T12:49:00Z",
        },
        {
          bucketId: "3p-5h",
          displayName: "Five Hour Limit Remaining",
          window: "5h",
          remainingFraction: 1,
        },
      ],
    },
  ],
  models: [],
};

const refreshedQuota: QuotaResponse = {
  ...initialQuota,
  groups: [
    {
      displayName: "Gemini Models",
      buckets: [
        {
          bucketId: "gemini-weekly",
          displayName: "Weekly Limit Remaining",
          window: "weekly",
          remainingFraction: 0.48,
          resetTime: "2026-12-25T01:29:28Z",
        },
        {
          bucketId: "gemini-5h",
          displayName: "Five Hour Limit Remaining",
          window: "5h",
          remainingFraction: 0.65,
          resetTime: "2026-12-19T08:30:36Z",
        },
      ],
    },
  ],
};

describe("QuotaCapsule", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.quota).mockResolvedValue(initialQuota);
  });

  it("renders compact Gemini and Claude 5h/weekly summary on the pill", async () => {
    render(<QuotaCapsule />);

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Quota" });
      expect(btn).toHaveTextContent("Gemini 5h 72% · Wk 52%");
      expect(btn).toHaveTextContent("Claude 5h 100% · Wk 50%");
    });
  });

  it("opens detail popover on click with plan, groups, credits, and closes on Escape", async () => {
    render(<QuotaCapsule />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Quota" })).toHaveTextContent(
        "Gemini 5h 72%",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Quota" }));
    const dialog = screen.getByRole("dialog", { name: "Quota" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Google AI Pro");
    expect(dialog).toHaveTextContent("Gemini Models");
    expect(dialog).toHaveTextContent("Claude and GPT models");
    expect(dialog).toHaveTextContent("Remaining 72%");
    expect(dialog).toHaveTextContent("AI Credits: 120");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("omits outer refresh button and refreshes automatically on open and via popover button", async () => {
    vi.mocked(api.quota)
      .mockResolvedValueOnce(initialQuota)
      .mockResolvedValueOnce(refreshedQuota)
      .mockResolvedValueOnce({
        ...refreshedQuota,
        groups: [
          {
            displayName: "Gemini Models",
            buckets: [
              {
                bucketId: "gemini-5h",
                displayName: "Five Hour Limit Remaining",
                window: "5h",
                remainingFraction: 0.61,
              },
            ],
          },
        ],
      });

    render(<QuotaCapsule />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Quota" })).toHaveTextContent(
        "Gemini 5h 72%",
      );
    });

    // No outer refresh button
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();

    // Opening detail popover triggers automatic refresh
    fireEvent.click(screen.getByRole("button", { name: "Quota" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Quota" })).toHaveTextContent(
        "Gemini 5h 65% · Wk 48%",
      );
    });
    expect(api.quota).toHaveBeenCalledTimes(2);

    // Popover refresh button still works
    fireEvent.click(screen.getByRole("button", { name: /⟳ Refresh/ }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Quota" })).toHaveTextContent(
        "Gemini 5h 61%",
      );
    });
    expect(api.quota).toHaveBeenCalledTimes(3);
  });
});
