import { useState, type ReactElement } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check } from "lucide-react";
import type { StaffCabinet } from "../cabinet-admin/staff-switch";
import "./staff-cabinet-switcher.css";

export type StaffCabinetSwitcherProps = {
  cabinets: StaffCabinet[];
  activeCabinetId: string;
  onSwitch: (workspaceId: string) => Promise<void>;
};

export function StaffCabinetSwitcher({
  cabinets,
  activeCabinetId,
  onSwitch,
  children,
}: StaffCabinetSwitcherProps & { children: ReactElement }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function select(workspaceId: string) {
    setPending(true);
    setError("");
    try {
      await onSwitch(workspaceId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось открыть кабинет.");
      setPending(false);
    }
  }

  return (
    <Popover.Root onOpenChange={() => !pending && setError("")}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="staff-cabinet-popover"
          align="start"
          sideOffset={5}
          collisionPadding={14}
          aria-label="Выбор кабинета"
        >
          <h2>Кабинеты</h2>
          <ul className="staff-cabinet-list">
            {cabinets.map(({ id, name, sandbox }) => {
              const active = id === activeCabinetId;
              return (
                <li key={id}>
                  {active ? (
                    <div className="staff-current-cabinet" aria-current="true">
                      <span>{sandbox ? `${name} · тестовый` : name}</span>
                      <Check size={16} aria-label="Текущий кабинет" />
                    </div>
                  ) : (
                    <button type="button" disabled={pending} onClick={() => void select(id)}>
                      <span>{sandbox ? `${name} · тестовый` : name}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {pending && <p role="status">Открываем кабинет…</p>}
          {error && (
            <p role="alert" className="staff-cabinet-error">
              {error}
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
