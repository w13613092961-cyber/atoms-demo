export interface RecommendedPrompt {
  id: string;
  label: string;
  tag: string;
  prompt: string;
}

export interface ShowcaseTemplate {
  templateId: string;
  title: string;
  subtitle: string;
  badge: string;
  originalPrompt: string;
  storageKeys: string[];
  sourceCode: string;
  sourceCss: string;
  seedData: Record<string, unknown>;
}

export const RECOMMENDED_PROMPTS: RecommendedPrompt[] = [
  {
    id: "habit-tracker",
    label: "每日习惯打卡",
    tag: "推荐演示 · 含持久化",
    prompt:
      "帮我创建一个每日习惯打卡应用，支持添加习惯、完成今日打卡、查看今日完成率，并自动保存打卡数据，整体采用简洁现代的紫色风格。",
  },
  {
    id: "expense-tracker",
    label: "个人记账助手",
    tag: "含图表 · 含持久化",
    prompt:
      "帮我做一个个人收支记账本，支持记录收入和支出（分类、金额、备注）、按类型筛选、展示总收入/总支出/结余和分类柱状图，且刷新页面后数据保留。",
  },
  {
    id: "kanban-board",
    label: "团队任务看板",
    tag: "多状态交互 · 含持久化",
    prompt:
      "帮我创建一个轻量团队任务看板，包含待办、进行中、已完成三列，支持新建任务、设置优先级、左右流转状态、删除任务并自动持久化保存。",
  },
];

export const SHOWCASE_TEMPLATES: ShowcaseTemplate[] = [
  {
    templateId: "habit-tracker",
    title: "每日习惯打卡",
    subtitle: "支持自定义习惯、每日打卡、连续天数与完成率统计，数据自动持久化。",
    badge: "预置示例 · 数据持久化",
    originalPrompt: RECOMMENDED_PROMPTS[0].prompt,
    storageKeys: ["habits_v1"],
    seedData: {
      habits_v1: [
        { id: "h1", name: "阅读 30 分钟", category: "学习", doneToday: true, streak: 6 },
        { id: "h2", name: "运动 20 分钟", category: "健康", doneToday: false, streak: 3 },
        { id: "h3", name: "复盘当日工作", category: "效率", doneToday: true, streak: 9 },
      ],
    },
    sourceCss: `
.ht-wrap { max-width: 760px; margin: 0 auto; padding: 28px 20px 48px; }
.ht-hero { background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); color: #fff; border-radius: 18px; padding: 24px 26px; box-shadow: 0 12px 28px rgba(99, 102, 241, 0.22); margin-bottom: 22px; }
.ht-hero-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.ht-title { margin: 0; font-size: 24px; font-weight: 700; }
.ht-sub { margin: 6px 0 0; opacity: 0.9; font-size: 14px; }
.ht-rate-box { background: rgba(255,255,255,0.16); backdrop-filter: blur(8px); padding: 12px 18px; border-radius: 14px; text-align: right; min-width: 128px; }
.ht-rate-num { font-size: 28px; font-weight: 800; line-height: 1.1; }
.ht-rate-lbl { font-size: 12px; opacity: 0.9; }
.ht-bar-bg { height: 8px; background: rgba(255,255,255,0.22); border-radius: 999px; margin-top: 18px; overflow: hidden; }
.ht-bar-fill { height: 100%; background: #ffffff; border-radius: 999px; transition: width 0.3s ease; }
.ht-form { display: flex; gap: 10px; margin-bottom: 20px; flex-wrap: wrap; }
.ht-input { flex: 1; min-width: 200px; padding: 11px 14px; border: 1px solid #e2e8f0; border-radius: 12px; background: #fff; outline: none; }
.ht-input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.12); }
.ht-select { padding: 11px 12px; border: 1px solid #e2e8f0; border-radius: 12px; background: #fff; }
.ht-btn { padding: 11px 18px; border: none; border-radius: 12px; background: #6366f1; color: #fff; font-weight: 600; }
.ht-btn:hover { background: #4f46e5; }
.ht-list { display: flex; flex-direction: column; gap: 12px; }
.ht-card { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px 16px; transition: border-color 0.2s, transform 0.15s; }
.ht-card.done { border-color: #c4b5fd; background: #faf8ff; }
.ht-left { display: flex; align-items: center; gap: 12px; }
.ht-check { width: 24px; height: 24px; border-radius: 8px; border: 2px solid #cbd5e1; background: #fff; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; }
.ht-check.checked { background: #7c3aed; border-color: #7c3aed; }
.ht-name { font-weight: 600; font-size: 15px; color: #0f172a; }
.ht-name.done { text-decoration: line-through; color: #64748b; }
.ht-meta { display: flex; gap: 8px; margin-top: 3px; font-size: 12px; color: #64748b; }
.ht-pill { background: #f1f5f9; padding: 2px 8px; border-radius: 999px; }
.ht-del { border: none; background: transparent; color: #94a3b8; padding: 6px 8px; border-radius: 8px; }
.ht-del:hover { color: #ef4444; background: #fef2f2; }
.ht-status { font-size: 12px; color: #64748b; text-align: right; margin-top: 14px; }
`,
    sourceCode: `function App() {
  const DEFAULT_HABITS = [
    { id: "h1", name: "阅读 30 分钟", category: "学习", doneToday: true, streak: 6 },
    { id: "h2", name: "运动 20 分钟", category: "健康", doneToday: false, streak: 3 },
    { id: "h3", name: "复盘当日工作", category: "效率", doneToday: true, streak: 9 }
  ];

  const [habits, setHabits] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("学习");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    atomsDB.get("habits_v1").then((saved) => {
      if (!active) return;
      if (Array.isArray(saved)) {
        setHabits(saved);
      } else {
        setHabits(DEFAULT_HABITS);
        atomsDB.set("habits_v1", DEFAULT_HABITS).catch(() => {});
      }
      setLoaded(true);
    }).catch(() => {
      if (active) {
        setHabits(DEFAULT_HABITS);
        setLoaded(true);
      }
    });
    return () => { active = false; };
  }, []);

  function persist(next) {
    setHabits(next);
    setSaving(true);
    atomsDB.set("habits_v1", next).finally(() => setSaving(false));
  }

  function handleAdd(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const item = {
      id: (crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()),
      name: trimmed,
      category,
      doneToday: false,
      streak: 0
    };
    persist([item, ...habits]);
    setName("");
  }

  function toggleHabit(id) {
    const next = habits.map((h) => {
      if (h.id !== id) return h;
      const doneToday = !h.doneToday;
      const streak = doneToday ? (h.streak || 0) + 1 : Math.max(0, (h.streak || 0) - 1);
      return { ...h, doneToday, streak };
    });
    persist(next);
  }

  function removeHabit(id) {
    persist(habits.filter((h) => h.id !== id));
  }

  const completed = habits.filter((h) => h.doneToday).length;
  const rate = habits.length > 0 ? Math.round((completed / habits.length) * 100) : 0;
  const today = new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });

  return (
    <div className="ht-wrap">
      <div className="ht-hero">
        <div className="ht-hero-top">
          <div>
            <h1 className="ht-title">每日习惯打卡</h1>
            <p className="ht-sub">{today} · 已完成 {completed} / {habits.length} 项</p>
          </div>
          <div className="ht-rate-box">
            <div className="ht-rate-num">{rate}%</div>
            <div className="ht-rate-lbl">今日完成率</div>
          </div>
        </div>
        <div className="ht-bar-bg">
          <div className="ht-bar-fill" style={{ width: rate + "%" }} />
        </div>
      </div>

      <form className="ht-form" onSubmit={handleAdd}>
        <input
          className="ht-input"
          placeholder="输入一个新习惯，例如：背 30 个单词..."
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select className="ht-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="学习">学习</option>
          <option value="健康">健康</option>
          <option value="效率">效率</option>
          <option value="生活">生活</option>
        </select>
        <button className="ht-btn" type="submit">添加习惯</button>
      </form>

      {!loaded ? (
        <div style={{ textAlign: "center", padding: "32px", color: "#64748b" }}>正在加载打卡记录...</div>
      ) : habits.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px", background: "#fff", borderRadius: "14px", border: "1px dashed #cbd5e1", color: "#64748b" }}>
          还没有习惯，添加你的第一个每日目标吧
        </div>
      ) : (
        <div className="ht-list">
          {habits.map((h) => (
            <div key={h.id} className={"ht-card" + (h.doneToday ? " done" : "")}>
              <div className="ht-left">
                <button
                  type="button"
                  className={"ht-check" + (h.doneToday ? " checked" : "")}
                  onClick={() => toggleHabit(h.id)}
                  aria-label="切换打卡状态"
                >
                  {h.doneToday ? "✓" : ""}
                </button>
                <div>
                  <div className={"ht-name" + (h.doneToday ? " done" : "")}>{h.name}</div>
                  <div className="ht-meta">
                    <span className="ht-pill">{h.category}</span>
                    <span>连续 {h.streak || 0} 天</span>
                  </div>
                </div>
              </div>
              <button type="button" className="ht-del" onClick={() => removeHabit(h.id)}>删除</button>
            </div>
          ))}
        </div>
      )}
      <div className="ht-status">{saving ? "正在同步保存至云端数据库..." : "数据已持久化 · 刷新页面不会丢失"}</div>
    </div>
  );
}`,
  },
  {
    templateId: "kanban-board",
    title: "团队 Kanban 任务看板",
    subtitle: "待办 / 进行中 / 已完成三列状态流转，支持优先级标签与实时持久化。",
    badge: "预置示例 · 多列交互",
    originalPrompt: RECOMMENDED_PROMPTS[2].prompt,
    storageKeys: ["kanban_tasks_v1"],
    seedData: {
      kanban_tasks_v1: [
        { id: "k1", title: "完成 PRD 与技术方案终审", priority: "高", status: "done" },
        { id: "k2", title: "实现零外部 CDN 浏览器沙箱", priority: "高", status: "doing" },
        { id: "k3", title: "补充双无痕窗口权限隔离测试", priority: "中", status: "todo" },
      ],
    },
    sourceCss: `
.kb-wrap { max-width: 1040px; margin: 0 auto; padding: 24px 18px 40px; }
.kb-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
.kb-title { margin: 0; font-size: 22px; font-weight: 700; }
.kb-form { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 20px; background: #fff; padding: 12px; border-radius: 14px; border: 1px solid #e2e8f0; }
.kb-input { flex: 1; min-width: 220px; padding: 9px 12px; border: 1px solid #e2e8f0; border-radius: 10px; outline: none; }
.kb-select { padding: 9px 10px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
.kb-btn { padding: 9px 16px; border: none; border-radius: 10px; background: #0f172a; color: #fff; font-weight: 600; }
.kb-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
.kb-col { background: #f1f5f9; border-radius: 16px; padding: 14px; min-height: 360px; }
.kb-col-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; font-weight: 700; font-size: 14px; color: #334155; }
.kb-count { background: #fff; padding: 2px 9px; border-radius: 999px; font-size: 12px; color: #475569; }
.kb-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; margin-bottom: 10px; box-shadow: 0 1px 2px rgba(15,23,42,0.04); }
.kb-card-title { font-weight: 600; font-size: 14px; margin-bottom: 10px; color: #0f172a; }
.kb-card-foot { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.kb-badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; }
.kb-badge.高 { background: #fee2e2; color: #b91c1c; }
.kb-badge.中 { background: #fef3c7; color: #b45309; }
.kb-badge.低 { background: #e0f2fe; color: #0369a1; }
.kb-actions { display: flex; gap: 4px; }
.kb-mini { border: 1px solid #e2e8f0; background: #f8fafc; color: #334155; border-radius: 7px; padding: 3px 8px; font-size: 12px; }
.kb-mini:hover { background: #e2e8f0; }
.kb-mini.del:hover { background: #fee2e2; color: #b91c1c; border-color: #fecaca; }
`,
    sourceCode: `function App() {
  const DEFAULT_TASKS = [
    { id: "k1", title: "完成 PRD 与技术方案终审", priority: "高", status: "done" },
    { id: "k2", title: "实现零外部 CDN 浏览器沙箱", priority: "高", status: "doing" },
    { id: "k3", title: "补充双无痕窗口权限隔离测试", priority: "中", status: "todo" }
  ];
  const COLS = [
    { key: "todo", label: "待办 Todo" },
    { key: "doing", label: "进行中 In Progress" },
    { key: "done", label: "已完成 Done" }
  ];

  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("中");

  useEffect(() => {
    let mounted = true;
    atomsDB.get("kanban_tasks_v1").then((saved) => {
      if (!mounted) return;
      if (Array.isArray(saved)) {
        setTasks(saved);
      } else {
        setTasks(DEFAULT_TASKS);
        atomsDB.set("kanban_tasks_v1", DEFAULT_TASKS).catch(() => {});
      }
    }).catch(() => {
      if (mounted) setTasks(DEFAULT_TASKS);
    });
    return () => { mounted = false; };
  }, []);

  function save(next) {
    setTasks(next);
    atomsDB.set("kanban_tasks_v1", next).catch(() => {});
  }

  function addTask(e) {
    e.preventDefault();
    if (!title.trim()) return;
    const item = {
      id: (crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()),
      title: title.trim(),
      priority,
      status: "todo"
    };
    save([item, ...tasks]);
    setTitle("");
  }

  function moveTask(id, dir) {
    const order = ["todo", "doing", "done"];
    const next = tasks.map((t) => {
      if (t.id !== id) return t;
      const idx = order.indexOf(t.status);
      const nextIdx = Math.min(order.length - 1, Math.max(0, idx + dir));
      return { ...t, status: order[nextIdx] };
    });
    save(next);
  }

  function deleteTask(id) {
    save(tasks.filter((t) => t.id !== id));
  }

  return (
    <div className="kb-wrap">
      <div className="kb-header">
        <h1 className="kb-title">团队任务看板</h1>
        <span style={{ fontSize: "13px", color: "#64748b" }}>共 {tasks.length} 项任务 · 自动持久化</span>
      </div>

      <form className="kb-form" onSubmit={addTask}>
        <input
          className="kb-input"
          placeholder="输入任务标题..."
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <select className="kb-select" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="高">高优先级</option>
          <option value="中">中优先级</option>
          <option value="低">低优先级</option>
        </select>
        <button className="kb-btn" type="submit">新建任务</button>
      </form>

      <div className="kb-grid">
        {COLS.map((col, colIdx) => {
          const list = tasks.filter((t) => t.status === col.key);
          return (
            <div key={col.key} className="kb-col">
              <div className="kb-col-head">
                <span>{col.label}</span>
                <span className="kb-count">{list.length}</span>
              </div>
              {list.map((t) => (
                <div key={t.id} className="kb-card">
                  <div className="kb-card-title">{t.title}</div>
                  <div className="kb-card-foot">
                    <span className={"kb-badge " + t.priority}>{t.priority}</span>
                    <div className="kb-actions">
                      {colIdx > 0 && (
                        <button type="button" className="kb-mini" onClick={() => moveTask(t.id, -1)}>←</button>
                      )}
                      {colIdx < COLS.length - 1 && (
                        <button type="button" className="kb-mini" onClick={() => moveTask(t.id, 1)}>→</button>
                      )}
                      <button type="button" className="kb-mini del" onClick={() => deleteTask(t.id)}>×</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}`,
  },
  {
    templateId: "expense-dashboard",
    title: "个人收支分析看板",
    subtitle: "收支流水记录、分类筛选、结余统计与原生 SVG 分类支出柱状图。",
    badge: "预置示例 · 可视化图表",
    originalPrompt: RECOMMENDED_PROMPTS[1].prompt,
    storageKeys: ["expenses_v1"],
    seedData: {
      expenses_v1: [
        { id: "e1", type: "income", category: "薪资", amount: 18000, note: "月度工资" },
        { id: "e2", type: "expense", category: "餐饮", amount: 1450, note: "日常聚餐与咖啡" },
        { id: "e3", type: "expense", category: "交通", amount: 420, note: "地铁与打车" },
        { id: "e4", type: "expense", category: "订阅", amount: 680, note: "AI Coding 工具订阅" },
      ],
    },
    sourceCss: `
.ex-wrap { max-width: 880px; margin: 0 auto; padding: 24px 18px 44px; }
.ex-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 20px; }
.ex-stat { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 18px; }
.ex-stat-lbl { font-size: 12px; color: #64748b; }
.ex-stat-val { font-size: 24px; font-weight: 800; margin-top: 6px; }
.ex-panel { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 18px; margin-bottom: 18px; }
.ex-form { display: flex; gap: 8px; flex-wrap: wrap; }
.ex-input, .ex-select { padding: 9px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
.ex-btn { padding: 9px 16px; border: none; border-radius: 10px; background: #4f46e5; color: #fff; font-weight: 600; }
.ex-row { display: flex; justify-content: space-between; align-items: center; padding: 11px 0; border-bottom: 1px solid #f1f5f9; }
.ex-row:last-child { border-bottom: none; }
.ex-filter { display: flex; gap: 8px; margin-bottom: 12px; }
.ex-chip { border: 1px solid #e2e8f0; background: #f8fafc; padding: 5px 12px; border-radius: 999px; font-size: 12px; }
.ex-chip.active { background: #0f172a; color: #fff; border-color: #0f172a; }
`,
    sourceCode: `function App() {
  const DEFAULT_ROWS = [
    { id: "e1", type: "income", category: "薪资", amount: 18000, note: "月度工资" },
    { id: "e2", type: "expense", category: "餐饮", amount: 1450, note: "日常聚餐与咖啡" },
    { id: "e3", type: "expense", category: "交通", amount: 420, note: "地铁与打车" },
    { id: "e4", type: "expense", category: "订阅", amount: 680, note: "AI Coding 工具订阅" }
  ];

  const [rows, setRows] = useState([]);
  const [type, setType] = useState("expense");
  const [category, setCategory] = useState("餐饮");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    let active = true;
    atomsDB.get("expenses_v1").then((saved) => {
      if (!active) return;
      if (Array.isArray(saved)) {
        setRows(saved);
      } else {
        setRows(DEFAULT_ROWS);
        atomsDB.set("expenses_v1", DEFAULT_ROWS).catch(() => {});
      }
    }).catch(() => {
      if (active) setRows(DEFAULT_ROWS);
    });
    return () => { active = false; };
  }, []);

  function save(next) {
    setRows(next);
    atomsDB.set("expenses_v1", next).catch(() => {});
  }

  function handleAdd(e) {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return;
    const item = {
      id: (crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()),
      type,
      category,
      amount: Math.round(num * 100) / 100,
      note: note.trim() || category
    };
    save([item, ...rows]);
    setAmount("");
    setNote("");
  }

  function removeItem(id) {
    save(rows.filter((r) => r.id !== id));
  }

  const income = rows.filter((r) => r.type === "income").reduce((s, r) => s + r.amount, 0);
  const expense = rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.amount, 0);
  const balance = income - expense;

  const byCat = {};
  rows.filter((r) => r.type === "expense").forEach((r) => {
    byCat[r.category] = (byCat[r.category] || 0) + r.amount;
  });
  const catEntries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...catEntries.map((x) => x[1]));
  const visible = filter === "all" ? rows : rows.filter((r) => r.type === filter);

  return (
    <div className="ex-wrap">
      <h1 style={{ margin: "0 0 16px", fontSize: "22px" }}>个人收支分析看板</h1>
      <div className="ex-stats">
        <div className="ex-stat">
          <div className="ex-stat-lbl">总收入</div>
          <div className="ex-stat-val" style={{ color: "#059669" }}>¥{income.toLocaleString()}</div>
        </div>
        <div className="ex-stat">
          <div className="ex-stat-lbl">总支出</div>
          <div className="ex-stat-val" style={{ color: "#e11d48" }}>¥{expense.toLocaleString()}</div>
        </div>
        <div className="ex-stat">
          <div className="ex-stat-lbl">当前结余</div>
          <div className="ex-stat-val" style={{ color: "#4f46e5" }}>¥{balance.toLocaleString()}</div>
        </div>
      </div>

      <div className="ex-panel">
        <div style={{ fontWeight: 700, fontSize: "14px", marginBottom: "12px" }}>支出分类分布</div>
        {catEntries.length === 0 ? (
          <div style={{ color: "#64748b", fontSize: "13px" }}>暂无支出数据</div>
        ) : (
          <svg width="100%" height={catEntries.length * 36 + 10} viewBox={"0 0 600 " + (catEntries.length * 36 + 10)}>
            {catEntries.map(([cat, val], idx) => {
              const w = Math.max(16, Math.round((val / maxCat) * 380));
              const y = idx * 36 + 6;
              return (
                <g key={cat}>
                  <text x="0" y={y + 17} fontSize="13" fill="#334155">{cat}</text>
                  <rect x="80" y={y + 3} width={w} height="20" rx="6" fill="#6366f1" />
                  <text x={88 + w} y={y + 17} fontSize="12" fill="#475569">¥{val.toLocaleString()}</text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      <div className="ex-panel">
        <form className="ex-form" onSubmit={handleAdd}>
          <select className="ex-select" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="expense">支出</option>
            <option value="income">收入</option>
          </select>
          <select className="ex-select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="餐饮">餐饮</option>
            <option value="交通">交通</option>
            <option value="订阅">订阅</option>
            <option value="购物">购物</option>
            <option value="薪资">薪资</option>
            <option value="其他">其他</option>
          </select>
          <input className="ex-input" type="number" step="0.01" placeholder="金额" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: "110px" }} />
          <input className="ex-input" placeholder="备注说明" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: "160px" }} />
          <button className="ex-btn" type="submit">记一笔</button>
        </form>
      </div>

      <div className="ex-panel">
        <div className="ex-filter">
          {[["all", "全部"], ["expense", "仅支出"], ["income", "仅收入"]].map(([k, lbl]) => (
            <button key={k} type="button" className={"ex-chip" + (filter === k ? " active" : "")} onClick={() => setFilter(k)}>{lbl}</button>
          ))}
        </div>
        {visible.map((r) => (
          <div key={r.id} className="ex-row">
            <div>
              <strong>{r.note}</strong>
              <span style={{ marginLeft: "8px", fontSize: "12px", color: "#64748b" }}>{r.category}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <span style={{ fontWeight: 700, color: r.type === "income" ? "#059669" : "#e11d48" }}>
                {r.type === "income" ? "+" : "-"}¥{r.amount.toLocaleString()}
              </span>
              <button type="button" onClick={() => removeItem(r.id)} style={{ border: "none", background: "transparent", color: "#94a3b8" }}>删除</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}`,
  },
];

export function getShowcaseById(templateId: string): ShowcaseTemplate | undefined {
  return SHOWCASE_TEMPLATES.find((item) => item.templateId === templateId);
}
