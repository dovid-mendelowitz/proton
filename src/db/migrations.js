// Idempotent SQLite schema repair for both new and existing user databases.
// Keep this after the CREATE TABLE statements in src/db/index.js.
function ensureColumn(db, table, column, definition) {
  const exists = db.prepare(`PRAGMA table_info("${table}")`).all()
    .some(item => item.name === column)
  if (!exists) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`)
}

function runMigrations(db) {
  const migrations = [
    ['Transactions', 'value_date', 'TEXT'],
    ['Transactions', 'import_id', 'TEXT'],
    ['Transactions', 'settles_credit_card_id', 'INTEGER REFERENCES Accounts(id)'],
    ['Transactions', 'parent_id', 'INTEGER REFERENCES Transactions(id)'],
    ['Transactions', 'offset_group_id', 'INTEGER'],
    ['Transactions', 'insurance_id', 'INTEGER REFERENCES Insurance_Policies(id)'],
    ['Transactions', 'liability_id', 'INTEGER REFERENCES Liabilities(id)'],
    ['Transactions', 'recurring_id', 'INTEGER REFERENCES Recurring_Templates(id)'],
    ['Transactions', 'savings_goal_id', 'INTEGER REFERENCES Savings_Goals(id)'],
    ['Automation_Rules', 'account_id', 'INTEGER REFERENCES Accounts(id)'],
    ['Automation_Rules', 'min_amount', 'REAL'],
    ['Automation_Rules', 'max_amount', 'REAL'],
    ['Automation_Rules', 'valid_from', 'TEXT'],
    ['Automation_Rules', 'valid_to', 'TEXT'],
    ['Automation_Rules', 'enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['Recurring_Templates', 'season_months', 'TEXT'],
    ['Accounts', 'billing_day', 'INTEGER'],
    ['Accounts', 'settlement_account_id', 'INTEGER REFERENCES Accounts(id)'],
    ['Accounts', 'current_balance', 'REAL'],
    ['Accounts', 'balance_updated_at', 'TEXT'],
    ['Assets', 'exchange', 'TEXT'],
    ['Assets', 'last_api_price', 'REAL'],
    ['Assets', 'price_currency', "TEXT DEFAULT 'ILS'"],
    ['Assets', 'price_override', 'REAL'],
    ['Assets', 'price_updated_at', 'TEXT'],
    ['Assets', 'purchase_price', 'REAL'],
    ['Assets', 'purchase_date', 'TEXT'],
    ['Transactions', 'external_ref', 'TEXT'],
    ['Categories', 'exclude_budget', 'INTEGER NOT NULL DEFAULT 0'],
    ['Categories', 'exclude_maaser', 'INTEGER NOT NULL DEFAULT 0'],
  ]

  const apply = db.transaction(() => {
    for (const [table, column, definition] of migrations) {
      ensureColumn(db, table, column, definition)
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS Schema_Migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    db.prepare(`
      INSERT OR IGNORE INTO Schema_Migrations (name) VALUES (?)
    `).run('repair_missing_columns_v1')

    // זיכרון קישור בין שם חיוב אשראי בעו"ש לכרטיס האשראי
    db.exec(`
      CREATE TABLE IF NOT EXISTS Card_Charge_Links (
        charge_key      TEXT PRIMARY KEY,
        card_account_id INTEGER NOT NULL
      )
    `)

    // תנועה ששויכה לקטגוריה מסומנת (או שהאב שלה מסומן) מקבלת את הסימון אוטומטית.
    // בעדכון — רק כשהקטגוריה השתנתה בפועל, כדי לא לדרוס בחירה ידנית של המשתמש.
    const flagExpr = col => `(SELECT MAX(COALESCE(c.${col},0), COALESCE(p.${col},0))
      FROM Categories c LEFT JOIN Categories p ON c.parent_id = p.id WHERE c.id = NEW.category_id)`
    const body = `
      UPDATE Transactions SET
        is_budgetary = CASE WHEN ${flagExpr('exclude_budget')} = 1 THEN 0 ELSE is_budgetary END,
        is_maaser_obligated = CASE WHEN ${flagExpr('exclude_maaser')} = 1 THEN 0 ELSE is_maaser_obligated END
      WHERE id = NEW.id;`
    db.exec(`
      DROP TRIGGER IF EXISTS trg_tx_category_flags_ins;
      CREATE TRIGGER trg_tx_category_flags_ins AFTER INSERT ON Transactions
      WHEN NEW.category_id IS NOT NULL
      BEGIN ${body} END;
      DROP TRIGGER IF EXISTS trg_tx_category_flags_upd;
      CREATE TRIGGER trg_tx_category_flags_upd AFTER UPDATE OF category_id ON Transactions
      WHEN NEW.category_id IS NOT NULL AND NEW.category_id IS NOT OLD.category_id
      BEGIN ${body} END;
    `)
  })

  apply()
}

module.exports = { runMigrations }
