import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center bg-nav px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid size-10 place-items-center rounded-md bg-accent text-sm font-bold text-white">P</div>
          <h1 className="text-lg font-semibold text-white">Sign in</h1>
          <p className="mt-1 text-sm text-nav-text">Point of sale and business management</p>
        </div>
        <div className="rounded-lg bg-surface p-6 shadow-sm">
          {sp.reason === "inactive" ? (
            <p className="mb-4 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">Your session ended or your account is not active.</p>
          ) : null}
          <LoginForm next={sp.next ?? ""} />
        </div>
      </div>
    </main>
  );
}
