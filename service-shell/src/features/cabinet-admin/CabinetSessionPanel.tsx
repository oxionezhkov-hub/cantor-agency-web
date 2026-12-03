import { LogOut } from "lucide-react";
export type CabinetSessionControls = { logout: () => void; loading: boolean; error: string };
export function CabinetSessionPanel({ session }: { session: CabinetSessionControls }) {
  return (
    <div className="st-cabinet-exit">
      {session.error && <p role="alert">{session.error}</p>}
      <button className="st-cabinet-exit-button" type="button" onClick={session.logout}>
        <LogOut size={15} aria-hidden="true" /> Выйти из кабинета
      </button>
    </div>
  );
}
