// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import React from "react";

vi.mock("convex/react", () => ({ useQuery: () => undefined }));

import { AccessPreview } from "../shared";
import { ADMIN_PERMISSIONS } from "@/convex/lib/access/catalog";

afterEach(cleanup);

describe("AccessPreview", () => {
  test("lists what each portal opens and flags sensitive permissions", () => {
    render(<AccessPreview permissions={["members.view", "support.use", "partner.book"]} />);
    expect(screen.getByText(/Sensitive: View members, Customer service/)).toBeInTheDocument();
    const admin = screen.getByText("Admin console").closest("div")!.parentElement!;
    expect(within(admin).getByText(/3 of \d+ pages/)).toBeInTheDocument();
    const employer = screen.getByText("Employer portal").closest("div")!.parentElement!;
    expect(within(employer).getByText("No access")).toBeInTheDocument();
  });

  test("an owner sees every partner's book and handles employer uploads from the console", () => {
    render(<AccessPreview permissions={ADMIN_PERMISSIONS} isOwner isStaff />);
    const partner = screen.getByText("Partner portal").closest("div")!.parentElement!;
    expect(within(partner).getByText(/Admin view · (\d+) of \1 pages/)).toBeInTheDocument();
    const employer = screen.getByText("Employer portal").closest("div")!.parentElement!;
    expect(within(employer).getByText("Handled in the admin console")).toBeInTheDocument();
    expect(screen.queryByText("No access")).not.toBeInTheDocument();
  });

  test("a partner's own pages are not labelled as the admin view", () => {
    render(<AccessPreview permissions={["partner.book", "partner.resources"]} />);
    const partner = screen.getByText("Partner portal").closest("div")!.parentElement!;
    expect(within(partner).getByText(/^\d+ of \d+ pages$/)).toBeInTheDocument();
  });

  test("says plainly when someone has no access at all", () => {
    render(<AccessPreview permissions={[]} />);
    expect(screen.getByText(/every portal is closed/)).toBeInTheDocument();
  });
});
