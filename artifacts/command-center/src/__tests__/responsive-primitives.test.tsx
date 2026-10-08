import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "fs";
import path from "path";
import { Table, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TabsList, Tabs } from "@/components/ui/tabs";

describe("shared responsive primitives", () => {
  it("wraps tables in a contained horizontal scroll region", () => {
    const { container } = render(
      <Table><TableBody><TableRow><TableCell>cell</TableCell></TableRow></TableBody></Table>,
    );
    const wrap = container.querySelector("[data-table-scroll]") as HTMLElement;
    expect(wrap).toBeTruthy();
    expect(wrap.className).toContain("overflow-x-auto");
    expect(wrap.className).toContain("max-w-full");
  });

  it("bounds dialogs to the viewport with internal scroll", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>T</DialogTitle>
          <DialogDescription>D</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dlg = screen.getByRole("dialog");
    expect(dlg.className).toContain("max-h-[calc(100dvh-2rem)]");
    expect(dlg.className).toContain("overflow-y-auto");
    expect(dlg.className).toContain("w-[calc(100vw-1.5rem)]");
  });

  it("uses 16px-capable input text and a 40px phone touch height", () => {
    render(<Input aria-label="x" />);
    const el = screen.getByLabelText("x");
    expect(el.className).toContain("text-base");
    expect(el.className).toContain("h-10");
  });

  it("lets tab lists scroll horizontally instead of overflowing", () => {
    render(<Tabs defaultValue="a"><TabsList data-testid="tl" /></Tabs>);
    expect(screen.getByTestId("tl").className).toContain("overflow-x-auto");
  });

  it("ships explicit mobile CSS rules without global overflow hiding", () => {
    const css = readFileSync(path.resolve(__dirname, "../index.css"), "utf8");
    expect(css).toContain("font-size: 16px");
    expect(css).toContain(".nx-composer");
    expect(css).toMatch(/\[data-table-scroll\] > table/);
    expect(css).not.toMatch(/body\s*{[^}]*overflow-x:\s*hidden/);
  });
});
