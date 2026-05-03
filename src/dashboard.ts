import http from 'http';
import { listApplications, getStatistics } from './database.js';
import { getRecentLogs } from './logger.js';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function generateHTML(): string {
  const stats = getStatistics();
  const applications = listApplications(100);
  const logs = getRecentLogs().reverse();

  const tableRows = applications.map(c => `
    <tr>
      <td>${c.application_date}</td>
      <td>${c.platform}</td>
      <td>${c.company}</td>
      <td>${c.job_title}</td>
      <td><span class="score ${c.score && c.score >= 7 ? 'high' : c.score && c.score >= 5 ? 'mid' : 'low'}">${c.score || '-'}</span></td>
      <td><span class="status ${c.status}">${c.status}</span></td>
      <td><a href="${c.url}" target="_blank">View</a></td>
    </tr>
  `).join('');

  const platformRows = stats.byPlatform.map(p => `
    <div class="stat-card">
      <div class="stat-value">${p.total}</div>
      <div class="stat-label">${p.platform}</div>
      <div class="stat-sub">Avg Score: ${p.average_score ? p.average_score.toFixed(1) : '-'}</div>
    </div>
  `).join('');

  const logLines = logs.map(line => {
    const levelMatch = line.match(/\[(INFO|WARN|ERROR|TOOL|AGENT|FAILURE|URL)\]/);
    const level = levelMatch ? levelMatch[1].toLowerCase() : 'info';
    let content = line;
    if (level === 'url') {
      const urlMatch = line.match(/\] \[URL\] (.*)/);
      if (urlMatch) {
        content = `<span class="url-icon">🌐</span> <a href="${urlMatch[1]}" target="_blank" style="color: inherit; text-decoration: none;">${urlMatch[1]}</a>`;
      }
    }
    return `<div class="log-line ${level}">${content}</div>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="refresh" content="5">
<title>Job Bot - Command Center</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;700&display=swap');
  @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap');

  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { 
    font-family: 'Outfit', sans-serif; 
    background: #0f172a; 
    color: #e2e8f0; 
    padding: 24px; 
    line-height: 1.5;
  }
  
  .container { max-width: 1400px; margin: 0 auto; }
  
  header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 32px; }
  h1 { font-size: 28px; font-weight: 700; background: linear-gradient(135deg, #38bdf8, #818cf8); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
  
  .header-actions { display: flex; gap: 12px; align-items: center; }
  .btn-outline {
    padding: 8px 16px;
    border-radius: 100px;
    border: 1px solid rgba(56, 189, 248, 0.4);
    color: #38bdf8;
    text-decoration: none;
    font-size: 14px;
    font-weight: 600;
    transition: all 0.2s;
  }
  .btn-outline:hover {
    background: rgba(56, 189, 248, 0.1);
    transform: translateY(-2px);
  }
  
  .dashboard-grid {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 24px;
  }
  
  .main-column { display: flex; flex-direction: column; gap: 24px; }
  
  .section-title { font-size: 18px; font-weight: 600; margin-bottom: 16px; color: #f8fafc; display: flex; align-items: center; gap: 8px; }
  .section-title::before { content: ''; width: 4px; height: 18px; background: #38bdf8; border-radius: 2px; }

  .stats { display: flex; gap: 16px; flex-wrap: wrap; }
  .stat-card { 
    background: #1e293b; 
    border-radius: 16px; 
    padding: 24px; 
    flex: 1;
    min-width: 180px;
    border: 1px solid rgba(255, 255, 255, 0.05);
    transition: transform 0.2s;
  }
  .stat-card:hover { transform: translateY(-4px); border-color: rgba(56, 189, 248, 0.3); }
  .stat-value { font-size: 36px; font-weight: 700; color: #38bdf8; }
  .stat-label { font-size: 14px; color: #94a3b8; margin-top: 4px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.5px; }
  .stat-sub { font-size: 12px; color: #64748b; margin-top: 8px; }

  .table-container { 
    background: #1e293b; 
    border-radius: 16px; 
    overflow: hidden; 
    border: 1px solid rgba(255, 255, 255, 0.05);
  }
  table { width: 100%; border-collapse: collapse; }
  th { background: #334155; padding: 14px 20px; text-align: left; font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px; font-weight: 600; }
  td { padding: 14px 20px; border-top: 1px solid #334155; font-size: 14px; color: #cbd5e1; }
  tr:hover { background: #334155; }
  
  .score { display: inline-block; width: 32px; height: 32px; line-height: 32px; text-align: center; border-radius: 8px; font-size: 14px; font-weight: 700; }
  .score.high { background: rgba(22, 101, 52, 0.2); color: #4ade80; border: 1px solid rgba(74, 222, 128, 0.2); }
  .score.mid { background: rgba(133, 77, 14, 0.2); color: #fbbf24; border: 1px solid rgba(251, 191, 36, 0.2); }
  .score.low { background: rgba(153, 27, 27, 0.2); color: #fca5a5; border: 1px solid rgba(252, 165, 165, 0.2); }
  
  .status { padding: 6px 12px; border-radius: 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
  .status.applied { background: rgba(22, 101, 52, 0.2); color: #4ade80; }
  .status.dry-run { background: rgba(30, 64, 175, 0.2); color: #93c5fd; }
  
  .activity-feed {
    background: #0f172a;
    border-radius: 16px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    padding: 20px;
    height: calc(100vh - 150px);
    display: flex;
    flex-direction: column;
    box-shadow: inset 0 2px 20px rgba(0,0,0,0.5);
  }
  
  .log-container {
    flex: 1;
    overflow-y: auto;
    font-family: 'JetBrains Mono', monospace;
    font-size: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  
  .log-line { padding: 4px 8px; border-radius: 4px; white-space: pre-wrap; word-break: break-all; }
  .log-line.url { color: #22d3ee; background: rgba(34, 211, 238, 0.05); font-size: 11px; border-bottom: 1px solid rgba(34, 211, 238, 0.1); padding: 6px 8px; margin-bottom: 4px; }
  .url-icon { margin-right: 6px; opacity: 0.8; }
  .log-line.agent { color: #38bdf8; background: rgba(56, 189, 248, 0.05); }
  .log-line.tool { color: #818cf8; background: rgba(129, 140, 248, 0.05); }
  .log-line.error, .log-line.failure { color: #f87171; background: rgba(248, 113, 113, 0.05); border-left: 2px solid #ef4444; }
  .log-line.warn { color: #fbbf24; background: rgba(251, 191, 36, 0.05); }
  .log-line.info { color: #94a3b8; }

  ::-webkit-scrollbar { width: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #334155; border-radius: 10px; }
  ::-webkit-scrollbar-thumb:hover { background: #475569; }

  .empty { text-align: center; padding: 64px; color: #64748b; font-style: italic; }
</style>
</head>
<body>
  <div class="container">
    <header>
      <h1>AI Job Bot — Command Center</h1>
      <div class="header-actions">
        <a href="/infographic" target="_blank" class="btn-outline">View Process Flow</a>
        <div style="font-size: 14px; color: #94a3b8; display: flex; align-items: center; gap: 8px;">
          Live Pulse: <span style="color: #4ade80; display: flex; align-items: center; gap: 4px;"><span style="width: 8px; height: 8px; background: #4ade80; border-radius: 50%;"></span> Active</span>
        </div>
      </div>
    </header>

    <div class="dashboard-grid">
      <div class="main-column">
        <div class="section">
          <div class="section-title">Overview Statistics</div>
          <div class="stats">
            <div class="stat-card">
              <div class="stat-value">${stats.today.total}</div>
              <div class="stat-label">Applications Today</div>
              <div class="stat-sub">Avg Score: ${stats.today.average_score ? stats.today.average_score.toFixed(1) : '-'}</div>
            </div>
            <div class="stat-card">
              <div class="stat-value">${stats.total}</div>
              <div class="stat-label">Total Lifetime</div>
            </div>
            ${platformRows}
          </div>
        </div>

        <div class="section">
          <div class="section-title">Latest Applications</div>
          <div class="table-container">
            ${applications.length > 0 ? `
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Portal</th>
                  <th>Company</th>
                  <th>Role</th>
                  <th>Score</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${tableRows}
              </tbody>
            </table>
            ` : '<div class="empty">Scanning targeted job portals for Salesforce roles in the USA...</div>'}
          </div>
        </div>
      </div>

      <div class="side-column">
        <div class="section-title">Live Activity Stream</div>
        <div class="activity-feed">
          <div class="log-container">
            ${logLines || '<div style="color: #64748b; font-style: italic;">Awaiting first event...</div>'}
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function startDashboard(port: number): void {
  const server = http.createServer((req, res) => {
    if (req.url === '/infographic') {
      const infographicPath = path.resolve(__dirname, '..', 'process_infographic.html');
      if (existsSync(infographicPath)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(readFileSync(infographicPath));
        return;
      }
    }
    
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(generateHTML());
  });

  server.listen(port, () => {
    console.log(`[DASHBOARD] Running at http://localhost:${port}`);
  });
}
