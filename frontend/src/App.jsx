import { useEffect, useState } from 'react';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const initial = { amount: 850, hour: 2, distance_from_home_km: 420, is_international: true, transactions_last_24h: 8, merchant_risk: 0.8 };
const samples = [
  { label: 'Low-risk example', values: { amount: 450, hour: 14, distance_from_home_km: 3, is_international: false, transactions_last_24h: 1, merchant_risk: 0.1 } },
  { label: 'Unusual activity', values: { amount: 18500, hour: 1, distance_from_home_km: 620, is_international: true, transactions_last_24h: 11, merchant_risk: 0.9 } },
  { label: 'Review example', values: { amount: 5200, hour: 20, distance_from_home_km: 85, is_international: false, transactions_last_24h: 4, merchant_risk: 0.5 } }
];

export default function App() {
  const [form, setForm] = useState(initial);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [error, setError] = useState('');
  const [apiStatus, setApiStatus] = useState('checking');
  const [displayScore, setDisplayScore] = useState(0);
  const [history, setHistory] = useState(() => {
    try {
      const saved = localStorage.getItem('fraudshield-history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(appleMobile);
    setIsInstalled(
      window.matchMedia('(display-mode: standalone)').matches ||
      navigator.standalone === true
    );

    const handleInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setShowInstallHelp(false);
    };

    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function installApp() {
    if (!installPrompt) {
      setShowInstallHelp(true);
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstallPrompt(null);
  }

  // Verify the deployed API so the dashboard never stays stuck on CHECKING.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);

    async function checkApiHealth() {
      try {
        const response = await fetch(API_BASE_URL + '/health', {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal
        });
        if (!response.ok) throw new Error('Health check failed (' + response.status + ')');
        const body = await response.json();
        if (body.status !== 'ok') throw new Error('API did not report a healthy status');
        if (active) setApiStatus('online');
      } catch {
        if (active) setApiStatus('offline');
      } finally {
        window.clearTimeout(timeout);
      }
    }

    checkApiHealth();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('fraudshield-history', JSON.stringify(history));
    } catch (storageError) {
      console.warn('Could not save analysis history in this browser.', storageError);
    }
  }, [history]);

  useEffect(() => {
    if (!result) { setDisplayScore(0); return; }
    const target = result.fraud_probability * 100;
    const duration = 950;
    let start;
    let frame;
    const animate = (timestamp) => {
      if (!start) start = timestamp;
      const progress = Math.min((timestamp - start) / duration, 1);
      setDisplayScore(target * (1 - Math.pow(1 - progress, 4)));
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [result]);

  function update(key, value) { setForm(current => ({ ...current, [key]: value })); }
  function loadSample(sample) {
    setForm(sample.values);
    setResult(null);
    setError('');
  }
  function resetForm() {
    setForm(initial);
    setResult(null);
    setError('');
  }
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError(''); setResult(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(API_BASE_URL + '/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = typeof body.detail === 'string' ? body.detail : 'The analysis service returned an unexpected response.';
        throw new Error(detail + ' (HTTP ' + response.status + ')');
      }
      if (typeof body.fraud_probability !== 'number' || !body.risk_level || !Array.isArray(body.signals)) {
        throw new Error('The API response is missing required analysis fields. Please try again.');
      }
      setResult(body);
      setHistory(items => [{ id: Date.now(), amount: form.amount, risk: body.risk_level, probability: body.fraud_probability, time: new Date().toLocaleTimeString() }, ...items].slice(0, 8));
    } catch (err) {
      if (err.name === 'AbortError') {
        setError('Analysis took longer than 30 seconds and was stopped. The free API may be waking up — please try again.');
      } else if (err instanceof TypeError) {
        setError('Could not reach the analysis API. Check your connection and try again.');
      } else {
        setError(err.message || 'Something went wrong during analysis. Please try again.');
      }
    } finally {
      window.clearTimeout(timeout);
      setLoading(false);
    }
  }

  const highCount = history.filter(item => item.risk.toLowerCase() === 'high').length;
  const mediumCount = history.filter(item => item.risk.toLowerCase() === 'medium').length;
  const lowCount = history.filter(item => item.risk.toLowerCase() === 'low').length;
  const total = history.length || 1;
  function exportHistory() {
    if (!history.length) return;
    const columns = ['Transaction ID', 'Amount (INR)', 'Risk Level', 'Fraud Probability (%)', 'Time'];
    const rows = history.map(item => [
      item.id,
      item.amount,
      item.risk,
      (Number(item.probability) * 100).toFixed(2),
      item.time
    ]);
    const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const csv = [columns, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fraudshield-analysis-history.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }



  function exportPdfReport() {
    if (!history.length) return;
    const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
    const rows = history.map(item => `<tr><td>${safe(item.id)}</td><td>₹${Number(item.amount).toLocaleString('en-IN')}</td><td>${safe(item.risk)}</td><td>${(Number(item.probability) * 100).toFixed(1)}%</td><td>${safe(item.time)}</td></tr>`).join('');
    const report = window.open('', '_blank');
    if (!report) {
      setError('Please allow pop-ups for this site to create your PDF report.');
      return;
    }
    report.document.write(`<!doctype html><html><head><title>WFraudN@X Report</title><style>
      *{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#18232c;margin:36px;line-height:1.5}
      h1{margin:0;color:#203d2b} .sub{color:#657580;margin:6px 0 24px}
      .summary{display:flex;gap:12px;margin:20px 0}.card{border:1px solid #d8e0e4;border-radius:8px;padding:14px;flex:1}
      .card span{display:block;color:#657580;font-size:12px}.card strong{font-size:24px}
      .high{color:#b63e3e}.medium{color:#986b17}.low{color:#38733c}
      h2{font-size:17px;margin-top:28px}table{width:100%;border-collapse:collapse;font-size:12px}
      th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #e1e7ea}th{background:#f1f5f3}
      .note{margin-top:28px;padding:12px;background:#f5f7f6;color:#56656d;font-size:11px}
      @media print{body{margin:18mm}.summary{break-inside:avoid}tr{break-inside:avoid}}
    </style></head><body>
      <h1>WFraudN@X</h1><p class="sub">Transaction risk analysis report · Generated ${safe(new Date().toLocaleString())}</p>
      <div class="summary">
        <div class="card"><span>Total analysed</span><strong>${history.length}</strong></div>
        <div class="card"><span>High risk</span><strong class="high">${highCount}</strong></div>
        <div class="card"><span>Medium risk</span><strong class="medium">${mediumCount}</strong></div>
        <div class="card"><span>Low risk</span><strong class="low">${lowCount}</strong></div>
      </div>
      <h2>Recent transaction analyses</h2>
      <table><thead><tr><th>Transaction ID</th><th>Amount</th><th>Risk</th><th>Fraud probability</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="note"><strong>Important:</strong> This report is generated from a synthetic educational demo model. It is not a financial audit, a confirmed fraud finding, or advice for real financial decisions. History is stored only in this browser.</p>
      <script>window.onload=()=>window.print()<\/script>
    </body></html>`);
    report.document.close();
  }

  return <main className="shell">
    <div className="ambient ambient-one" aria-hidden="true" /><div className="ambient ambient-two" aria-hidden="true" />
    <header className="topbar"><div className="brand-lockup"><div className="brand-mark">W</div><div><p className="eyebrow">AI-POWERED FRAUD DETECTION</p><h1>WFraudN<span>@X</span></h1></div></div>{!isInstalled && (installPrompt || isIOS) && <button type="button" className="install-app" onClick={installApp}>Install App</button>}</header>
    {showInstallHelp && <div className="install-help" role="status">To install on iPhone: open this page in Safari, tap the Share icon, then choose <strong>Add to Home Screen</strong>.</div>}
    <section className="intro reveal">
      <div className="intro-copy"><p className="eyebrow">RISK ANALYSIS WORKSPACE</p><h2>Know the risk.<br/><em>Before it escalates.</em></h2><p className="muted">Submit transaction details to estimate fraud risk using a machine-learning model.</p><div className="intro-actions"><a className="primary-link" href="#analyser">Start analysis <span aria-hidden="true">↗</span></a>{history.length > 0 && <a className="secondary-link" href="#activity">View activity</a>}</div></div>
      <div className={'status status-' + apiStatus} role="status"><i/> API {apiStatus === 'checking' ? 'CHECKING' : apiStatus.toUpperCase()} · DEMO</div>
    </section>
    <section className="project-overview reveal" aria-label="Project overview">
      <div className="overview-heading"><p className="eyebrow">BUILT FOR TRANSACTION RISK EXPLORATION</p><h3>A clearer view of suspicious patterns.</h3><p className="muted">WFraudN@X is a portfolio demonstration of an end-to-end machine-learning workflow — from transaction inputs to an interpretable risk estimate.</p></div>
      <div className="overview-grid">
        <article className="overview-card"><span className="overview-number">01</span><h4>Submit a scenario</h4><p>Explore transaction amount, timing, distance, frequency and merchant-risk inputs.</p></article>
        <article className="overview-card"><span className="overview-number">02</span><h4>Review model output</h4><p>See an estimated probability, a risk band and the signals that influenced the result.</p></article>
        <article className="overview-card"><span className="overview-number">03</span><h4>Understand the context</h4><p>Use the recommended next step as a starting point for manual review — never as an automatic decision.</p></article>
      </div>
      <div className="overview-stack"><span>REACT + VITE</span><span>FASTAPI</span><span>SCIKIT-LEARN</span><span>RANDOM FOREST</span></div>
      <p className="demo-notice"><strong>Demo data only.</strong> This model uses synthetic training data and is not validated for real financial decisions. Do not enter real customer or payment information.</p>
    </section>
    <section id="analyser" className="panel input-panel reveal delay-one">
      <div className="panel-heading"><div><p className="eyebrow">TRANSACTION INPUT</p><h3>Analyse a transaction</h3></div><span className="step">01 / INPUT</span></div>
      <div className="sample-toolbar">
        <span className="sample-label">QUICK TEST SCENARIOS</span>
        <div className="sample-buttons">{samples.map(sample => <button type="button" className="sample-button" key={sample.label} onClick={() => loadSample(sample)}>{sample.label}</button>)}</div>
      </div>
      <form onSubmit={submit}>
        <label>Transaction amount (₹)<input type="number" min="0" value={form.amount} onChange={e=>update('amount', Number(e.target.value))}/></label>
        <label>Transaction hour (0–23)<input type="number" min="0" max="23" value={form.hour} onChange={e=>update('hour', Number(e.target.value))}/></label>
        <label>Distance from home (km)<input type="number" min="0" value={form.distance_from_home_km} onChange={e=>update('distance_from_home_km', Number(e.target.value))}/></label>
        <label>Transactions in last 24 hours<input type="number" min="0" value={form.transactions_last_24h} onChange={e=>update('transactions_last_24h', Number(e.target.value))}/></label>
        <label className="wide">Merchant risk score <strong>{Number(form.merchant_risk).toFixed(2)}</strong><input type="range" min="0" max="1" step="0.05" value={form.merchant_risk} onChange={e=>update('merchant_risk', Number(e.target.value))}/></label>
        <label className="toggle"><input type="checkbox" checked={form.is_international} onChange={e=>update('is_international', e.target.checked)}/> International transaction</label>
        <div className="form-actions"><button disabled={loading} className={loading ? 'analyzing' : ''}>{loading && <span className="spinner" aria-hidden="true"/>}{loading ? 'Analysing transaction…' : <>Run fraud analysis</>}</button><button type="button" className="reset-form" onClick={resetForm} disabled={loading}>Reset inputs</button></div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    {result && <section className="result panel result-enter" aria-live="polite">
      <div className="panel-heading"><div><p className="eyebrow">MODEL OUTPUT</p><h3>Risk assessment</h3></div><span className={'risk ' + result.risk_level.toLowerCase()}>{result.risk_level} RISK</span></div>
      <div className="score">{displayScore.toFixed(1)}<small>%</small></div>
      <div className="meter" role="progressbar" aria-label="Estimated fraud probability" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Number(displayScore.toFixed(1))}><span className={result.risk_level.toLowerCase()} style={{width: displayScore + '%'}}/></div>
      <div className="risk-scale" aria-label="Risk score thresholds"><span>LOW <b>0–34%</b></span><span>MEDIUM <b>35–69%</b></span><span>HIGH <b>70–100%</b></span></div>
      <p className="muted">Estimated fraud probability · synthetic demo model</p>
      <div className={'risk-guidance guidance-' + result.risk_level.toLowerCase()}>
        <p className="eyebrow">WHAT THIS RESULT MEANS</p>
        <strong>{result.risk_level === 'HIGH' ? 'Elevated risk indicators' : result.risk_level === 'MEDIUM' ? 'Some indicators need a closer look' : 'Fewer warning indicators in this example'}</strong>
        <p>{result.risk_level === 'HIGH' ? 'The demo model assigned a high score to this transaction. Treat it as a prompt for careful manual review, not proof of fraud.' : result.risk_level === 'MEDIUM' ? 'The demo model found a moderate level of risk. Verify the transaction details before deciding what to do.' : 'The demo model assigned a lower score. A low score does not guarantee that a transaction is safe.'}</p>
      </div>
      <h4>Recommended next step</h4><p>{result.recommended_action}</p><h4>Input indicators</h4>
      <ul>{result.signals.map((signal,index)=><li className="signal-enter" style={{animationDelay: (index*90) + 'ms'}} key={signal}>{signal}</li>)}</ul>
    </section>}

    {history.length > 0 && <section id="activity" className="analytics panel result-enter">
      <div className="panel-heading"><div><p className="eyebrow">SAVED OVERVIEW</p><h3>Analysis activity</h3></div><div className="history-actions"><button type="button" className="export-history" onClick={exportHistory}>Export CSV</button><button type="button" className="export-pdf" onClick={exportPdfReport}>Save PDF</button><button type="button" className="clear-history" onClick={() => setHistory([])}>Clear history</button></div></div>
      <div className="stat-grid">
        <div className="stat-card"><span>Analysed</span><strong>{history.length}</strong></div>
        <div className="stat-card"><span>High risk</span><strong className="stat-high">{highCount}</strong></div>
        <div className="stat-card"><span>Medium risk</span><strong className="stat-medium">{mediumCount}</strong></div>
        <div className="stat-card"><span>Low risk</span><strong className="stat-low">{lowCount}</strong></div>
      </div>
      <div className="distribution"><div className="distribution-label"><span>Risk distribution</span><span>{history.length} checks</span></div>
        <div className="distribution-bar"><i className="bar-high" style={{width: (highCount/total*100)+'%'}}/><i className="bar-medium" style={{width: (mediumCount/total*100)+'%'}}/><i className="bar-low" style={{width: (lowCount/total*100)+'%'}}/></div>
        <div className="legend"><span><i className="dot-high"/> High</span><span><i className="dot-medium"/> Medium</span><span><i className="dot-low"/> Low</span></div>
      </div>
      <h4>Recent transactions</h4>
      <div className="history-list">{history.map(item => <div className="history-row" key={item.id}>
        <div><strong>₹{Number(item.amount).toLocaleString('en-IN')}</strong><small>{item.time}</small></div>
        <span className={'risk '+item.risk.toLowerCase()}>{item.risk}</span>
        <strong className="history-score">{(item.probability*100).toFixed(1)}%</strong>
      </div>)}</div>
      <p className="muted small-note">Saved in this browser on this device, including after refresh. Clearing browser data or using another browser/device will not carry this history over. Demo data only — do not enter real customer or payment information.</p>
    </section>}
    <footer>PORTFOLIO PROJECT · EDUCATIONAL USE ONLY · NOT FOR REAL FINANCIAL DECISIONS</footer>
  </main>;
}