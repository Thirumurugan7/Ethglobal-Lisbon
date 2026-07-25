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

export default function StepsPreview() {
  return (
    <div className={styles.wrap}>
      <PreviewSwitch active="/preview/steps" />
      <AppHeader />

      <div className={styles.stepsPage}>
        <div className={styles.hero}>
          <div className={styles.posTitle}>
            <span className={styles.liveDot} /> Your position
          </div>
          <div className={styles.heroTiles}>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Wallet sWETH</div>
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

        <Tabs />

        <div className={styles.track2}>
          <div className={`${styles.node} ${styles.nodeActive}`}>
            <div className={styles.nodeHead}>
              <span className={styles.stepNum}>1</span>
              <span style={{ fontWeight: 700 }}>Ship</span>
            </div>
            <div className={styles.nodeText}>Allocate coins to back the option. Tokens stay in your wallet.</div>
            <div className={styles.actionRow}>
              <button className={styles.btnS}>Approve</button>
              <button className={styles.btnP}>Ship</button>
            </div>
          </div>

          <div className={styles.arrow}>›</div>

          <div className={styles.node}>
            <div className={styles.nodeHead}>
              <span className={styles.stepNum}>2</span>
              <span style={{ fontWeight: 700 }}>Sell</span>
            </div>
            <div className={styles.nodeText}>Collect a 50 sUSDC premium and reserve 1 sWETH.</div>
            <div className={styles.actionRow}>
              <button className={styles.btnP}>Sell the call</button>
            </div>
          </div>

          <div className={styles.arrow}>›</div>

          <div className={styles.node}>
            <div className={styles.nodeHead}>
              <span className={styles.stepNum}>3</span>
              <span style={{ fontWeight: 700 }}>Exercise</span>
            </div>
            <div className={styles.nodeText}>Pay the strike, pull the collateral, free the reservation.</div>
            <div className={styles.actionRow}>
              <button className={styles.btnP}>Exercise</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
