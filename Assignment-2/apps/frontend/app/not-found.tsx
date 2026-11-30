import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <main className="mc-canvas-bg flex min-h-screen items-center justify-center p-6">
      <section className="mc-card max-w-md text-center" aria-labelledby="not-found-title">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1266B1]">404</p>
        <h1 id="not-found-title" className="mt-2 text-2xl font-extrabold text-[#172B45]">
          Page not found
        </h1>
        <p className="mt-2 text-sm text-[#64748B]">
          The requested MedCore page does not exist or is not available in this workspace.
        </p>
        <Link href="/login" className="mc-btn-primary mt-5 inline-flex rounded-xl px-5 py-2.5 text-sm">
          Return to sign in
        </Link>
      </section>
    </main>
  );
}
