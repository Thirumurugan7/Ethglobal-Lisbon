import styles from "../preview.module.css";
import { PreviewSwitch, AppHeader } from "../chrome";

function Tabs() {
  return (
    <div className={styles.tabs}>
      <button className={styles.tabActive}>
        Covered Call<span className={styles.tabSub}>sell an option</span>
      </button>
      <button className={styles.tab}>
        Guarded AMM<span className={styles.tabSub}>run a swap pool</span>
      </button>
      <button className={styles.tab}>
        Tokenized<span className={styles.tabSub}>mint an ERC-20</span>
      </button>
    </div>
  );
}

export default function TerminalPreview() {
  return (
    <div className={styles.wrap}>
      <PreviewSwitch active="/preview/terminal" />
      <AppHeader />

      <div className={styles.terminal}>
        {/* left rail: position + setup */}
        <aside className={styles.rail}>
          <div className={styles.card}>
            <div className={styles.posTitle}>
              <span className={styles.liveDot} /> Your position
            </div>
            <div className={styles.tiles} style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className={styles.tile}>
                <div className={styles.tileLabel}>Wallet</div>
                <div className={styles.tileVal}>5.0</div>
              </div>
              <div className={styles.tile}>
                <div className={styles.tileLabel}>Reserved</div>
                <div className={styles.tileVal}>3.1</div>
              </div>
              <div className={styles.tile}>
                <div className={styles.tileLabel}>Premiums</div>
                <div className={styles.tileVal}>50</div>
              </div>
              <div className={styles.tile}>
                <div className={styles.tileLabel}>Free</div>
                <div className={`${styles.tileVal} ${styles.tileGood}`}>1.9</div>
              </div>
            </div>
            <div className={styles.gaugeRow}>
              <span>Reserved</span>
              <span>62% committed</span>
              <span>Free</span>
            </div>
            <div className={styles.track}>
              <div className={styles.fill} />
            </div>
          </div>

          <div className={styles.railSetup}>
            <div className={styles.setupTitle}>Testnet setup</div>
            <div className={styles.setupRow}>
              <button className={styles.chip}>Mint sWETH</button>
              <button className={styles.chip}>Mint sUSDC</button>
              <button className={styles.chip}>Fund taker</button>
              <button className={styles.chip}>New position</button>
            </div>
          </div>
        </aside>

        {/* main: guided flow */}
        <main>
          <div className={styles.flowHead}>
            <Tabs />
          </div>

          <div className={styles.stepCard}>
            <div className={styles.stepCardHead}>
              <span className={styles.stepNum}>1</span>
              <span className={styles.stepCardTitle}>Ship the call collateral</span>
            </div>
            <div className={styles.stepCardText}>
              Back the option with coins. Tokens stay in your wallet; this only allocates them to the strategy.
            </div>
            <div className={styles.actionRow}>
              <button className={styles.btnS}>Approve sWETH</button>
              <button className={styles.btnP}>Ship collateral</button>
            </div>
          </div>

          <div className={styles.stepCard}>
            <div className={styles.stepCardHead}>
              <span className={styles.stepNum}>2</span>
              <span className={styles.stepCardTitle}>Sell the call</span>
            </div>
            <div className={styles.stepCardText}>Collect the premium. The buyer can exercise before expiry.</div>
            <div className={styles.facts} style={{ marginBottom: "0.9rem" }}>
              <span>
                Notional <span className={styles.factVal}>1 sWETH</span>
              </span>
              <span>
                Strike <span className={styles.factVal}>2000 sUSDC</span>
              </span>
              <span>
                Premium <span className={styles.factVal}>50 sUSDC</span>
              </span>
            </div>
            <div className={styles.actionRow}>
              <button className={styles.btnS}>Approve sUSDC</button>
              <button className={styles.btnP}>Sell, collect premium</button>
            </div>
          </div>

          <div className={styles.stepCard}>
            <div className={styles.stepCardHead}>
              <span className={styles.stepNum}>3</span>
              <span className={styles.stepCardTitle}>Exercise the call</span>
            </div>
            <div className={styles.stepCardText}>Pay the strike to pull the collateral out. Frees the reservation.</div>
            <div className={styles.actionRow}>
              <label className={styles.field} style={{ width: "10rem" }}>
                Collateral out (sWETH)
                <input className={styles.input} defaultValue="1" />
              </label>
              <button className={styles.btnS}>Approve sUSDC</button>
              <button className={styles.btnP}>Exercise</button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
