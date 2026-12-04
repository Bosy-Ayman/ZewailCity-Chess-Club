import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { useSWRData, clearSWRCache, primeSWRCache } from "./swrCache";

const SWRTestHarness = ({ cacheKey, fetcher }) => {
  const { data, error, isLoading, isValidating, retry } = useSWRData(cacheKey, fetcher, {
    staleTimeMs: 0,
  });

  return (
    <div>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="validating">{String(isValidating)}</span>
      <span data-testid="data">{data ? JSON.stringify(data) : "null"}</span>
      <span data-testid="error">{error ? error.message : "none"}</span>
      <button type="button" onClick={retry}>
        Retry
      </button>
    </div>
  );
};

describe("useSWRData stale-while-revalidate cache", () => {
  beforeEach(() => {
    clearSWRCache();
    localStorage.clear();
  });

  test("serves cached data immediately on repeat visits while revalidating", async () => {
    primeSWRCache("test_home", { title: "Cached Championship" });

    let resolveFresh;
    const fetcher = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveFresh = resolve;
        })
    );

    render(<SWRTestHarness cacheKey="test_home" fetcher={fetcher} />);

    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("data").textContent).toContain("Cached Championship");

    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
    resolveFresh({ title: "Fresh Championship" });

    await waitFor(() => {
      expect(screen.getByTestId("data").textContent).toContain("Fresh Championship");
    });
    expect(screen.getByTestId("error").textContent).toBe("none");
  });

  test("keeps last known data when a request fails and recovers on retry", async () => {
    primeSWRCache("test_retry", { players: ["Omar", "Bosy"] });

    const fetcher = jest
      .fn()
      .mockRejectedValueOnce(new Error("Network timeout"))
      .mockResolvedValueOnce({ players: ["Omar", "Bosy", "Youssef"] });

    render(<SWRTestHarness cacheKey="test_retry" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("Network timeout");
    });

    // Stale data must remain visible
    expect(screen.getByTestId("data").textContent).toContain("Omar");
    expect(screen.getByTestId("data").textContent).toContain("Bosy");

    fireEvent.click(screen.getByText("Retry"));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("none");
    });
    expect(screen.getByTestId("data").textContent).toContain("Youssef");
  });
});
