import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./landing.module.css";
import { Reveal } from "@/components/Reveal";
import { Logo, IconCall, IconAmm, IconToken, IconShield, IconWallet, IconSpark, IconLoop } from "@/components/icons";

const ETHERSCAN = "https://sepolia.etherscan.io/tx/";

const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <IconCall />,
    title: "Covered call",
    text: "Write an option against collateral that never leaves your wallet. Collect the premium, and the coins stay yours until the buyer exercises.",
  },
  {
    icon: <IconAmm />,
    title: "Guarded AMM",
    text: "Run a swap pool on the very same coins and earn the spread, while the guard makes sure a trade can never over-withdraw your collateral.",
  },
  {
    icon: <IconToken />,
    title: "Tokenized option",
    text: "Mint the option as a fungible ERC-20 that anyone can hold, resell on a SwapVM market, or redeem. Settlement runs through Aqua.",
  },
];

const STEPS = [
  { title: "Allocate, don't deposit", text: "You approve tokens once. Aqua assigns them to a strategy as a virtual balance. The tokens stay in your wallet." },
  { title: "Run strategies in parallel", text: "The same balance backs a covered call, an AMM pool, and a tokenized option at once. Each earns on its own." },
  { title: "The guard tracks promises", text: "Every sale reserves collateral. The SolvencyGuard knows exactly how much of your balance is spoken for." },
  { title: "Settle on-chain", text: "Exercise, swap, or redeem. Aqua pulls only the collateral that is owed, and the guard blocks anything unsafe." },
];

const PROOF = [
  { label: "Guarded swap", sub: "AMM trade under the guard", tx: "0xdbd4957ab9a3607aed9f712a7011ea321cdb992cdb5f8aa7788a65bc9a3d3f08" },
  { label: "Guard blocks it", sub: "over-withdrawal rejected on-chain", tx: "0x3ef2619d92afa91b2b1ecea21bd101db590061b893db19ccf31c7c32c0277bbc" },
  { label: "Option exercised", sub: "collateral delivered via Aqua", tx: "0xd9cef6866159f3305d791af1afe4897d1e5d02f822377dc2d935b8f9bc260302" },
  { label: "Tokenized and minted", sub: "option issued as an ERC-20", tx: "0xb25097b184ee949965c340438914f2a0366118f864bea46cb51b52b94d748479" },
];

export default function Landing() {
  return (
    <div className={styles.page}>
      <nav className={styles.nav}>
        <div className={styles.brand}>
          <Logo size={26} /> Superpose
        </div>
        <div className={styles.navRight}>
          <a className={styles.navLink} href="#how">How it works</a>
          <a className={styles.navLink} href="#architecture">Architecture</a>
          <a className={styles.navLink} href="#strategies">Strategies</a>
          <a className={styles.navLink} href="#ai">AI on 0G</a>
          <a className={styles.navLink} href="#proof">On-chain</a>
          <Link className={styles.navLink} href="/agent">Agent</Link>
          <Link href="/studio" className={`${styles.btnPrimary} ${styles.navCta}`}>
            Launch app
          </Link>
        </div>
      </nav>

      {/* ---------- hero ---------- */}
      <header className={styles.hero}>
        <div className={styles.heroInner}>
          <Reveal>
            <span className={styles.eyebrow}>
              <span className={styles.dot} /> Built on 1inch Aqua, SwapVM, and 0G
            </span>
            <h1 className={styles.title}>
              One pool of collateral.
              <br />
              <span className={styles.grad}>Every strategy at once.</span>
            </h1>
            <p className={styles.subtitle}>
              Superpose lets a single balance back a covered call, an automated market maker, and a tokenized option
              at the same time, kept solvent by an on-chain guard. On top, a verifiable AI on 0G reads your risk, and a
              self-improving agent can run the whole position for you. Trustless settlement, trustless intelligence.
            </p>
            <div className={styles.heroCtas}>
              <Link href="/studio" className={styles.btnPrimary}>
                Launch app
              </Link>
              <a href="#how" className={styles.btnGhost}>
                See how it works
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
                <span className={styles.heroStatLabel}>on-chain and guard-enforced</span>
              </div>
            </div>
          </Reveal>

          {/* mock position card */}
          <Reveal delay={120} className={styles.visual}>
            <div className={styles.mockCard}>
              <div className={styles.mockHead}>
                <span className={styles.mockTitle}>
                  <span className={styles.dot} /> Your position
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
              <span className={styles.chipDot} style={{ background: "var(--accent)" }} /> Covered call
            </div>
            <div className={`${styles.chip} ${styles.chipB}`}>
              <span className={styles.chipDot} style={{ background: "var(--accent-3)" }} /> Guarded AMM
            </div>
          </Reveal>
        </div>
      </header>

      {/* ---------- how it works ---------- */}
      <section id="how" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>How it works</span>
          <h2 className={styles.h2}>Capital efficiency without losing custody</h2>
          <p className={styles.lede}>
            Most DeFi asks you to lock tokens in one place per position. Aqua flips that. You keep your tokens and lend
            them out as accounting, so one balance can do several jobs at once.
          </p>
        </Reveal>
        <div className={styles.steps}>
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={i * 90} className={styles.step}>
              <div className={styles.stepNum}>{i + 1}</div>
              <div className={styles.stepTitle}>{s.title}</div>
              <div className={styles.stepText}>{s.text}</div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------- architecture ---------- */}
      <section id="architecture" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Architecture</span>
          <h2 className={styles.h2}>How the pieces fit together</h2>
          <p className={styles.lede}>
            Your wallet holds the tokens. Aqua tracks who is allowed to use them. Strategy apps compete for the same
            balance, and one guard keeps every claim solvent.
          </p>
        </Reveal>
        <Reveal delay={120} className={styles.arch}>
          <div className={styles.archFlow}>
            <div className={styles.archNode}>
              <div className={styles.archIcon}><IconWallet size={20} /></div>
              <div className={styles.archLabel}>Your wallet</div>
              <div className={styles.archSub}>sWETH and sUSDC stay here the entire time. No custody is ever handed over.</div>
            </div>

            <div className={styles.archChevron}>›</div>

            <div className={`${styles.archNode} ${styles.archNodeAccent}`}>
              <div className={styles.archIcon}><Logo size={20} /></div>
              <div className={styles.archLabel}>Aqua protocol</div>
              <div className={styles.archSub}>Assigns your balance to strategies as virtual allocations. Moves tokens only at settlement.</div>
              <div className={styles.archOps}>
                <span className={styles.archOp}>ship</span>
                <span className={styles.archOp}>pull</span>
                <span className={styles.archOp}>push</span>
              </div>
            </div>

            <div className={styles.archChevron}>›</div>

            <div className={styles.archApps}>
              <div className={styles.archApp}>
                <span className={styles.archAppDot} style={{ background: "var(--accent)" }} /> Covered call app
              </div>
              <div className={styles.archApp}>
                <span className={styles.archAppDot} style={{ background: "var(--accent-2)" }} /> Guarded AMM app
              </div>
              <div className={styles.archApp}>
                <span className={styles.archAppDot} style={{ background: "var(--accent-3)" }} /> Tokenized option app
              </div>
            </div>
          </div>

          <div className={styles.guardRail}>
            <span className={styles.guardRailTag}>SolvencyGuard</span>
            <span className={styles.guardRailText}>
              Every app reserves collateral through one guard. It compares your reserved total against your real wallet
              balance and reverts any withdrawal that would leave a promise unbacked.
            </span>
          </div>
        </Reveal>
      </section>

      {/* ---------- strategies ---------- */}
      <section id="strategies" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Three strategies</span>
          <h2 className={styles.h2}>Put the same coins to work three ways</h2>
          <p className={styles.lede}>
            Each strategy runs on its own, or stack them on one balance and let the guard keep you solvent across all of
            them.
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
            <span className={styles.kicker}>The safety layer</span>
            <h2 className={styles.h2}>The guard has the final say</h2>
            <p className={styles.lede}>
              Because one pile of coins backs everything, the real risk is spending coins you already promised. The
              guard records every reservation and rejects, at the contract level, any withdrawal that would break a
              promise. Trade freely up to your headroom. Cross it and it stops you cold.
            </p>
          </div>
          <div className={styles.guardCards}>
            <div className={styles.guardOkCard}>
              <IconShield size={18} /> Pull within headroom is allowed
            </div>
            <div className={styles.guardBlockCard}>
              <IconShield size={18} /> Over-pull reverts with <span className={styles.mono}>InsufficientHeadroom</span>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ---------- AI on 0G ---------- */}
      <section id="ai" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Intelligence on 0G</span>
          <h2 className={styles.h2}>A brain as trustless as the settlement</h2>
          <p className={styles.lede}>
            The guard is powerful but only ever says no, and only at the last instant. Superpose adds the foresight it
            cannot have, on 0G. Both the advisor and the autonomous agent reason on 0G Compute, so the intelligence is
            verifiable, not a hidden API.
          </p>
        </Reveal>
        <div className={styles.features}>
          <Reveal className={styles.feature}>
            <div className={styles.featureIcon}><IconSpark /></div>
            <div className={styles.featureTitle}>AI Risk Manager</div>
            <div className={styles.featureText}>
              Inside the studio, it reads your live position (free headroom, what is reserved, time to expiry) and
              returns a risk read with TEE-attested provenance. Advisory only: it never moves funds, so the guard stays
              the authority. AI proposes, the guard disposes.
            </div>
          </Reveal>
          <Reveal delay={110} className={styles.feature}>
            <div className={styles.featureIcon}><IconLoop /></div>
            <div className={styles.featureTitle}>Self-improving agent</div>
            <div className={styles.featureText}>
              An autonomous agent proposes a policy on 0G Compute, runs real transactions, is scored against the guard,
              and writes every episode to 0G Storage. Because over-pulls are penalized, it measurably learns to respect
              the guard, and its whole learning history is a replayable lineage on 0G Chain.
            </div>
          </Reveal>
        </div>
        <div className={styles.aiCta}>
          <Link href="/agent" className={styles.btnPrimary}>Meet the agent</Link>
          <span className={styles.aiCtaNote}>0G Compute for thinking, 0G Storage for memory, 0G Chain for the lineage.</span>
        </div>
      </section>

      {/* ---------- proof ---------- */}
      <section id="proof" className={styles.section}>
        <Reveal>
          <span className={styles.kicker}>Proven on-chain</span>
          <h2 className={styles.h2}>Not a mockup. Real Sepolia transactions</h2>
          <p className={styles.lede}>Every step of the story is live on-chain. Open the transactions and read them yourself.</p>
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
          Connect a wallet, mint test tokens, and walk every strategy, including the guard blocking an over-pull, live
          on Sepolia.
        </p>
        <Link href="/studio" className={styles.btnPrimary}>
          Launch app
        </Link>
      </Reveal>

      <footer className={styles.footer}>
        Superpose. Shared-collateral options and AMM on 1inch Aqua and SwapVM, with verifiable AI on 0G. Built for ETHGlobal.
      </footer>
    </div>
  );
}
