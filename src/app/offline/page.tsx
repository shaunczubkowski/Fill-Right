import type { Metadata } from "next";
import Link from "next/link";
import { ReloadButton } from "./ReloadButton";

export const metadata: Metadata = {
  title: "Offline",
};

export default function OfflinePage() {
  return (
    <main
      id="main-content"
      className="flex flex-1 flex-col items-center justify-center p-8 text-center"
    >
      <span className="text-4xl mb-4" aria-hidden="true">
        ⛽
      </span>
      <p className="text-2xl font-bold mb-2">FillRight</p>
      <h1 className="text-lg font-semibold mb-4">You&apos;re offline</h1>
      <p className="text-text-secondary mb-6 max-w-sm">
        This page isn&apos;t saved on your device, and there&apos;s no internet
        connection to load it. The calculator still works offline.
      </p>
      <div className="flex flex-col items-center gap-2">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center px-3 text-accent-hover dark:text-accent underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded"
        >
          Open the calculator
        </Link>
        <ReloadButton />
      </div>
    </main>
  );
}
