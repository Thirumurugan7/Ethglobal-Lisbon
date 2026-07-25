import styles from "../preview.module.css";
import { PreviewSwitch, AppHeader } from "../chrome";

function Tabs() {
  return (
    <div className={styles.tabs} style={{ margin: "0 auto" }}>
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

export default function FocusedPreview() {
  return (
    <div className={styles.wrap}>
      <PreviewSwitch active="/preview/focused" />
      <AppHeader />

      <div className={styles.focused}>
        <div className={styles.miniPos}>
          <span className={styles.miniStat}>62% committed</span>
          <span className={styles.miniTrack}>
            <span className={styles.fill} />
          </span>
          <span className={styles.miniStat}>
            Wallet <b>5.0</b> · Free <b>1.9</b>
          </span>
        </div>

        <Tabs />

        <div className={styles.focusCard}>
          <div className={styles.focusTop}>
            <div style={{ fontWeight: 750 }}>Covered Call</div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
              <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>Step 2 of 3</span>
              <span className={styles.dots}>
                <span className={styles.dotOn} />
                <span className={styles.dotOn} />
                <span className={styles.dotOff} />
              </span>
            </div>
          </div>
          <div className={styles.focusBody}>
            <div className={styles.rowBetween}>
              <span className={styles.rowLabel}>Notional</span>
              <span className={styles.rowVal}>1 sWETH</span>
            </div>
            <div className={styles.rowBetween}>
              <span className={styles.rowLabel}>Strike</span>
              <span className={styles.rowVal}>2000 sUSDC</span>
            </div>
            <div className={styles.rowBetween}>
              <span className={styles.rowLabel}>Premium you collect</span>
              <span className={styles.rowVal}>50 sUSDC</span>
            </div>
            <div style={{ height: 1, background: "var(--border)", margin: "0.3rem 0" }} />
            <button className={styles.btnS}>Approve sUSDC</button>
            <button className={styles.btnP} style={{ width: "100%" }}>
              Sell the call
            </button>
          </div>
        </div>

        <div style={{ textAlign: "center", fontSize: "0.82rem", color: "var(--muted)" }}>
          Prev: Ship collateral ✓ &nbsp;·&nbsp; Next: Exercise
        </div>
      </div>
    </div>
  );
}
