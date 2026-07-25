import styles from "../preview.module.css";
import { PreviewSwitch, AppHeader } from "../chrome";

function Coin({ glyph, alt }: { glyph: string; alt?: boolean }) {
  return <span className={`${styles.coin} ${alt ? styles.coinAlt : ""}`}>{glyph}</span>;
}

export default function FocusedPreview() {
  return (
    <div className={styles.wrap}>
      <PreviewSwitch active="/preview/focused" />
      <AppHeader />

      <div className={styles.focus2}>
        {/* strategy selector */}
        <div className={styles.strategyBar}>
          <button className={styles.sBtnOn}>Covered Call</button>
          <button className={styles.sBtn}>Guarded AMM</button>
          <button className={styles.sBtn}>Tokenized</button>
        </div>

        {/* stepper: Ship done, Sell active, Exercise to do */}
        <div className={styles.stepper}>
          <div className={styles.sNode}>
            <div className={`${styles.sCircle} ${styles.sCircleDone}`}>✓</div>
            <div className={styles.sName}>Ship</div>
          </div>
          <div className={`${styles.sBar} ${styles.sBarDone}`} />
          <div className={styles.sNode}>
            <div className={`${styles.sCircle} ${styles.sCircleActive}`}>2</div>
            <div className={`${styles.sName} ${styles.sNameActive}`}>Sell</div>
          </div>
          <div className={styles.sBar} />
          <div className={styles.sNode}>
            <div className={styles.sCircle}>3</div>
            <div className={styles.sName}>Exercise</div>
          </div>
        </div>

        {/* trade card */}
        <div className={styles.trade}>
          <div className={styles.tradeHead}>
            <div className={styles.tradeTitle}>Sell the call</div>
            <div className={styles.tradeSub}>Collect the premium now. The buyer may exercise any time before expiry.</div>
          </div>

          <div className={styles.line}>
            <span className={styles.lineLabel}>You lock as collateral</span>
            <span className={styles.pill}>
              <Coin glyph="Ξ" /> 1 sWETH
            </span>
          </div>
          <div className={styles.line}>
            <span className={styles.lineLabel}>You collect now</span>
            <span className={styles.pill}>
              <Coin glyph="$" alt /> 50 sUSDC
            </span>
          </div>
          <div className={styles.line}>
            <span className={styles.lineLabel}>Strike (buyer pays to exercise)</span>
            <span className={styles.pill}>2000 sUSDC</span>
          </div>

          <div className={styles.outcome}>
            <span className={styles.outcomeArrow}>➜</span>
            <span>
              After this, your free collateral goes <span className={styles.strike}>1.9</span>{" "}
              <span className={styles.grow}>0.9 sWETH</span>. The rest stays free for other strategies.
            </span>
          </div>

          <div className={styles.actions2}>
            <button className={styles.approveBtn}>
              <span className={styles.approveNum}>1</span> Approve sUSDC
            </button>
            <button className={styles.primary2}>
              <span className={styles.primaryNum}>2</span> Sell the call
            </button>
          </div>
        </div>

        <div className={styles.nav2}>
          <button className={styles.navBtn}>‹ Back to Ship</button>
          <button className={`${styles.navBtn} ${styles.navNext}`}>Next: Exercise ›</button>
        </div>
      </div>
    </div>
  );
}
