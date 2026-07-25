import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./landing.module.css";
import { Reveal } from "@/components/Reveal";
import { Logo, IconCall, IconAmm, IconToken, IconShield } from "@/components/icons";

const ETHERSCAN = "https://sepolia.etherscan.io/tx/";

const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <IconCall />,
    title: "Covered Call",
    text: "Write an option against collateral that never leaves your wallet. Collect the premium; the coins stay yours until the buyer exercises.",
  },
  {
    icon: <IconAmm />,
    title: "Guarded AMM",
    text: "Run a swap pool on the very same coins and earn the spread — while the SolvencyGuard makes sure you can never over-withdraw.",
  },
  {
    icon: <IconToken />,
    title: "Tokenized Option",
    text: "Mint the option as a fungible ERC-20 that anyone can hold, resell on a SwapVM market, or redeem — settled through Aqua.",
  },
];

const PROOF = [
  { label: "Guarded swap", sub: "AMM trade under the guard", tx: "0xdbd4957ab9a3607aed9f712a7011ea321cdb992cdb5f8aa7788a65bc9a3d3f08" },
  { label: "🛡 Guard blocks it", sub: "over-withdrawal rejected on-chain", tx: "0x3ef2619d92afa91b2b1ecea21bd101db590061b893db19ccf31c7c32c0277bbc" },
  { label: "Option exercised", sub: "collateral delivered via Aqua", tx: "0xd9cef6866159f3305d791af1afe4897d1e5d02f822377dc2d935b8f9bc260302" },
  { label: "Tokenized & minted", sub: "option issued as an ERC-20", tx: "0xb25097b184ee949965c340438914f2a0366118f864bea46cb51b52b94d748479" },
];

export default function Landing() {
  return (
    <div className={styles.page}>
      <nav className={styles.nav}>
        <div className={styles.brand}>
          <Logo size={26} /> Aqua Studio
        </div>
        <div className={styles.navRight}>
          <a className={styles.navLink} href="#strategies">Strategies</a>
          <a className={styles.navLink} href="#guard">The Guard</a>
          <a className={styles.navLink} href="#proof">On-chain</a>
          <Link href="/studio" className={`${styles.btnPrimary} ${styles.navCta}`}>
            Launch App →
          </Link>
        </div>
      </nav>

      {/* ---------- hero ---------- */}
      <header className={styles.hero}>
        <div className={styles.heroInner}>
          <Reveal>
            <span className={styles.eyebrow}>
              <span className={styles.dot} /> Built on Aqua + SwapVM
            </span>
            <h1 className={styles.title}>
              One pool of collateral.
              <br />
              <span className={styles.grad}>Every strategy at once.</span>
            </h1>
            <p className={styles.subtitle}>
              Your tokens never leave your wallet — yet the same coins back a covered call, an AMM, and a tokenized
              option simultaneously. A solvency guard makes over-commitment mathematically impossible.
            </p>
            <div className={styles.heroCtas}>
              <Link href="/studio" className={styles.btnPrimary}>
                Launch App →
              </Link>
              <a href="#guard" className={styles.btnGhost}>
                See how the guard works
              </a>
            </div>
            <div className={styles.heroStats}>
              <div className={styles.heroStat}>
                <span className={styles.heroStatVal}>0</span>
                <span className={styles.heroStatLabel}>tokens leave your wallet</span>
              </div>
              <div className={styles.heroStat}>
                <span className={styles.heroStatVal}>3</span>
                <span className={styles.heroStatLabel}>strategies, one collateral</span>
              </div>
              <div className={styles.heroStat}>
                <span className={styles.heroStatVal}>100%</span>
                <span className={styles.heroStatLabel}>on-chain, guard-enforced</span>
              </div>
            </div>
          </Reveal>

          {/* mock position card */}
          <Reveal delay={120} className={styles.visual}>
            <div className={styles.mockCard}>
              <div className={styles.mockHead}>
                <span className={styles.mockTitle}>
                  <span className={styles.dot} /> Your Position
                </span>
                <span className={styles.mockBadge}>Sepolia</span>
              </div>
              <div className={styles.mockTiles}>
                <div className={styles.mockTile}>
                  <div className={styles.mockTileLabel}>Wallet</div>
                  <div className={styles.mockTileVal}>5.0 sWETH</div>
                </div>
                <div className={styles.mockTile}>
                  <div className={styles.mockTileLabel}>Reserved</div>
                  <div className={styles.mockTileVal}>3.1</div>
                </div>
                <div className={styles.mockTile}>
                  <div className={styles.mockTileLabel}>Premiums</div>
                  <div className={styles.mockTileVal}>50 sUSDC</div>
                </div>
                <div className={styles.mockTile}>
                  <div className={styles.mockTileLabel}>Free</div>
                  <div className={`${styles.mockTileVal} ${styles.good}`}>1.9</div>
                </div>
              </div>
              <div className={styles.mockBarLabel}>
                <span>Reserved</span>
                <span>62% committed</span>
                <span>Free</span>
              </div>
              <div className={styles.mockTrack}>
                <div className={styles.mockFill} />
              </div>
            </div>
            <div className={`${styles.chip} ${styles.chipA}`}>
              <span className={styles.chipDot} style={{ background: "var(--accent)" }} /> Covered Call
            </div>
            <div className={`${styles.chip} ${styles.chipB}`}>
              <span className={styles.chipDot} style={{ background: "var(--accent-2)" }} /> Guarded AMM
            </div>
          </Reveal>
        </div>
      </header>

      {/* ---------- strategies ---------- */}
      <section id="strategies" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Three strategies</span>
          <h2 className={styles.h2}>Put the same coins to work, three ways</h2>
          <p className={styles.lede}>
            Each runs independently — or stack them on one balance and let the guard keep you solvent across all of them.
          </p>
        </Reveal>
        <div className={styles.features}>
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={i * 110} className={styles.feature}>
              <div className={styles.featureIcon}>{f.icon}</div>
              <div className={styles.featureTitle}>{f.title}</div>
              <div className={styles.featureText}>{f.text}</div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------- the guard ---------- */}
      <section id="guard" className={styles.section}>
        <Reveal className={styles.guard}>
          <div>
            <span className={styles.kicker}>The SolvencyGuard</span>
            <h2 className={styles.h2}>AI proposes. The guard disposes.</h2>
            <p className={styles.lede}>
              Because one pile of coins backs everything, the danger is spending coins you&apos;ve already promised. The
              guard tracks every reservation and rejects — at the contract level — any withdrawal that would break a
              promise. Trade freely up to your headroom; cross it and it stops you cold.
            </p>
          </div>
          <div className={styles.guardCards}>
            <div className={styles.guardOkCard}>
              <IconShield size={18} /> Pull within headroom — allowed
            </div>
            <div className={styles.guardBlockCard}>
              <IconShield size={18} /> Over-pull → <span className={styles.mono}>InsufficientHeadroom</span> — blocked
            </div>
          </div>
        </Reveal>
      </section>

      {/* ---------- proof ---------- */}
      <section id="proof" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Proven on-chain</span>
          <h2 className={styles.h2}>Not a mockup — real Sepolia transactions</h2>
          <p className={styles.lede}>Every step of the story is live on-chain. Open the transactions yourself.</p>
        </Reveal>
        <div className={styles.proof}>
          {PROOF.map((p, i) => (
            <Reveal key={p.tx} delay={i * 90}>
              <a className={styles.proofLink} href={`${ETHERSCAN}${p.tx}`} target="_blank" rel="noreferrer">
                <span className={styles.proofLabel}>{p.label}</span>
                <span className={styles.proofSub}>{p.sub} ↗</span>
              </a>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------- cta band ---------- */}
      <Reveal className={styles.ctaBand} as="section">
        <h2 className={styles.ctaTitle}>Try the shared-collateral studio</h2>
        <p className={styles.ctaSub}>
          Connect a wallet, mint test tokens, and walk every strategy — including the guard blocking an over-pull, live.
        </p>
        <Link href="/studio" className={styles.btnPrimary}>
          Launch App →
        </Link>
      </Reveal>

      <footer className={styles.footer}>
        Aqua Studio · shared-collateral options + AMM on Aqua &amp; SwapVM · built for ETHGlobal
      </footer>
    </div>
  );
}
