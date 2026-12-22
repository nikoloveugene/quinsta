import Link from "next/link";
import { AdminViewControl } from "@/components/AdminViewControl";
import { PersonaAvatar, type PersonaKind } from "@/components/PersonaAvatar";

export function PersonaSwitch({ current }: { current: PersonaKind }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="View">
      <AdminViewControl active={current === "admin"} />
      <Link
        href="/quote"
        className={`btn btn-sm gap-2 pl-1.5 ${
          current === "customer" ? "btn-primary" : "btn-ghost"
        }`}
        aria-current={current === "customer" ? "page" : undefined}
      >
        <PersonaAvatar persona="customer" active={current === "customer"} />
        Customer view
      </Link>
    </div>
  );
}
