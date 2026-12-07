"use client";

import "./globals.css";

import AppErrorFallback from "@/components/errors/AppErrorFallback";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    return (
        <html lang="en">
            <body className="bg-slate-50 font-sans">
                <AppErrorFallback error={error} reset={reset} />
            </body>
        </html>
    );
}
