import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppErrorFallback from "./AppErrorFallback";

describe("AppErrorFallback", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps server error details out of the recovery screen and retries the segment", async () => {
        const reset = vi.fn();
        const error = Object.assign(new Error("Database table details must not be exposed."), { digest: "123" });
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        render(<AppErrorFallback error={error} reset={reset} />);

        expect(screen.getByRole("heading", { name: "This page is temporarily unavailable." })).toBeInTheDocument();
        expect(screen.queryByText("Database table details must not be exposed.")).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole("button", { name: "Try again" }));

        expect(reset).toHaveBeenCalledOnce();
    });
});
