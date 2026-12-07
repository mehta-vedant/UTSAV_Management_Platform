"use client";

import { useEffect } from "react";

type AppErrorFallbackProps = {
    error: Error & { digest?: string };
    reset: () => void;
};

export default function AppErrorFallback({ error, reset }: AppErrorFallbackProps) {
    useEffect(() => {
        // Log the digest in the browser console without exposing error details in the UI.
        console.error("Unhandled application error", { digest: error.digest });
    }, [error]);

    return (
        <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 text-center">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-saffron-600">UTSAV</p>
            <h1 className="mt-3 text-2xl font-black text-slate-900">This page is temporarily unavailable.</h1>
            <p className="mt-3 text-sm leading-6 text-slate-600">
                A recent change may have completed. Please verify your activity before trying again.
            </p>
            <button
                type="button"
                onClick={reset}
                className="mt-6 rounded-xl bg-slate-950 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-saffron-500"
            >
                Try again
            </button>
        </main>
    );
}
