import Link from "next/link";
import styles from "./preview.module.css";
import { Logo } from "@/components/icons";

const OPTIONS = [
  { href: "/preview/terminal", label: "A · Terminal" },
  { href: "/preview/focused", label: "B · Focused card" },
  { href: "/preview/steps", label: "C · Step track" },
];

export function PreviewSwitch({ active }: { active: string }) {
  return (
    <div className={styles.switch}>
      <span className={styles.switchLabel}>Preview:</span>
      {OPTIONS.map((o) => (
        <Link
          key={o.href}
          href={o.href}
          className={o.href === active ? `${styles.switchLink} ${styles.switchLinkActive}` : styles.switchLink}
        >
          {o.label}
        </Link>
      ))}
      <Link href="/studio" className={styles.switchLink}>
        Current studio ↗
      </Link>
    </div>
  );
}

export function AppHeader() {
  return (
    <header className={styles.header}>
      <div className={styles.brand}>
        <Logo size={26} /> Aqua Studio
      </div>
      <div className={styles.headerRight}>
        <span className={styles.netPill}>
          <span className={styles.netOn}>Sepolia</span>
          <span className={styles.netOff}>Mainnet Fork</span>
        </span>
        <button className={styles.connect}>Connect Wallet</button>
      </div>
    </header>
  );
}
