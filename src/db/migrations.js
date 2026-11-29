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
    ['Transactions', 'reference', 'TEXT'],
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
    ['Recurring_Templates', 'minimum_commitment', 'INTEGER NOT NULL DEFAULT 1'],
    ['Recurring_Templates', 'generate_forecast', 'INTEGER NOT NULL DEFAULT 1'],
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
    ['Categories', 'exclude_budget', 'INTEGER NOT NULL DEFAULT 0'],
    ['Categories', 'exclude_maaser', 'INTEGER NOT NULL DEFAULT 0'],
  ]

  const apply = db.transaction(() => {
    const hasCategories = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='Categories'").get()
    for (const [table, column, definition] of migrations) {
      if (table === 'Categories' && !hasCategories) continue
      ensureColumn(db, table, column, definition)
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS Schema_Migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    db.exec(`
      CREATE TABLE IF NOT EXISTS Budget_Recurring_Imports (
        budget_period TEXT NOT NULL,
        recurring_id INTEGER NOT NULL,
        category_id INTEGER NOT NULL,
        monthly_amount REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (budget_period, recurring_id)
      );
      CREATE INDEX IF NOT EXISTS idx_budget_recurring_imports_period
        ON Budget_Recurring_Imports(budget_period, category_id);
    `)
    // Indexes for the transaction views and duplicate-risk lookup.
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_transactions_date_id
        ON Transactions(transaction_date DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_value_date
        ON Transactions(value_date, id);
      CREATE INDEX IF NOT EXISTS idx_transactions_account_type_date_amount
        ON Transactions(account_id, transaction_type, transaction_date, amount);
      CREATE INDEX IF NOT EXISTS idx_transactions_liability_date
        ON Transactions(liability_id, transaction_date);
      CREATE INDEX IF NOT EXISTS idx_transactions_recurring_date
        ON Transactions(recurring_id, transaction_date);
      CREATE INDEX IF NOT EXISTS idx_transactions_duplicate_lookup
        ON Transactions(account_id, transaction_type, lower(trim(COALESCE(business_entity,''))), amount, transaction_date);
      CREATE INDEX IF NOT EXISTS idx_automation_rules_match_category
        ON Automation_Rules(match_type, category_id, enabled);
    `)

    db.exec(`
      CREATE TABLE IF NOT EXISTS Merchant_Registry (
        normalized_name TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unrecognized' CHECK(status IN ('known','unrecognized')),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    db.exec(`
      CREATE TABLE IF NOT EXISTS Indirect_Savings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        saving_date TEXT NOT NULL,
        description TEXT NOT NULL,
        amount REAL NOT NULL CHECK(amount > 0),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    ensureColumn(db, 'Indirect_Savings', 'frequency', "TEXT NOT NULL DEFAULT 'once'")
    ensureColumn(db, 'Indirect_Savings', 'end_date', 'TEXT')

    db.exec(`
      CREATE TABLE IF NOT EXISTS Informal_Debt_Payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        debt_id INTEGER NOT NULL REFERENCES Informal_Debts(id) ON DELETE CASCADE,
        amount REAL NOT NULL CHECK(amount > 0),
        payment_date TEXT NOT NULL,
        transaction_id INTEGER REFERENCES Transactions(id) ON DELETE SET NULL,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_informal_debt_payment_transaction
        ON Informal_Debt_Payments(transaction_id)
        WHERE transaction_id IS NOT NULL;
    `)
    db.prepare(`
      INSERT OR IGNORE INTO Schema_Migrations (name) VALUES (?)
    `).run('repair_missing_columns_v1')
    db.prepare(`
      INSERT OR IGNORE INTO Schema_Migrations (name) VALUES (?)
    `).run('merchant_registry_v1')

    // זיכרון קישור בין שם חיוב אשראי בעו"ש לכרטיס האשראי
    db.exec(`
      CREATE TABLE IF NOT EXISTS Card_Charge_Links (
        charge_key      TEXT PRIMARY KEY,
        card_account_id INTEGER NOT NULL
      )
    `)

    // value_date לעולם לא ריק: אחרת תנועות בלי תאריך ערך נעלמות מהסכומים כשבסיס החישוב הוא "תאריך ערך".
    // וכשמשנים את תאריך העסקה והתאריכים היו זהים — הם נשארים זהים.
    db.exec(`
      UPDATE Transactions SET value_date = transaction_date WHERE value_date IS NULL OR value_date = '';
      DROP TRIGGER IF EXISTS trg_tx_value_date_ins;
      CREATE TRIGGER trg_tx_value_date_ins AFTER INSERT ON Transactions
      WHEN NEW.value_date IS NULL OR NEW.value_date = ''
      BEGIN UPDATE Transactions SET value_date = NEW.transaction_date WHERE id = NEW.id; END;
      DROP TRIGGER IF EXISTS trg_tx_value_date_upd;
      CREATE TRIGGER trg_tx_value_date_upd AFTER UPDATE OF value_date ON Transactions
      WHEN NEW.value_date IS NULL OR NEW.value_date = ''
      BEGIN UPDATE Transactions SET value_date = NEW.transaction_date WHERE id = NEW.id; END;
      DROP TRIGGER IF EXISTS trg_tx_value_date_follow;
      CREATE TRIGGER trg_tx_value_date_follow AFTER UPDATE OF transaction_date ON Transactions
      WHEN NEW.transaction_date IS NOT OLD.transaction_date AND OLD.value_date IS OLD.transaction_date
        AND NEW.value_date IS OLD.value_date
      BEGIN UPDATE Transactions SET value_date = NEW.transaction_date WHERE id = NEW.id; END;
    `)

    // צילום שווי נקי: שורה אחת ליום (כדי ש-ON CONFLICT יעבוד ולא יצטברו כפילויות)
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='Net_Worth_Snapshots'").get()) {
      db.exec(`
        DELETE FROM Net_Worth_Snapshots WHERE id NOT IN (SELECT MAX(id) FROM Net_Worth_Snapshots GROUP BY snapshot_date);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_net_worth_snapshot_date ON Net_Worth_Snapshots(snapshot_date);
      `)
    }

    // תנועה ששויכה לקטגוריה מסומנת (או שהאב שלה מסומן) מקבלת את הסימון אוטומטית.
    // בעדכון — רק כשהקטגוריה השתנתה בפועל, כדי לא לדרוס בחירה ידנית של המשתמש.
    const flagExpr = col => `(SELECT MAX(COALESCE(c.${col},0), COALESCE(p.${col},0))
      FROM Categories c LEFT JOIN Categories p ON c.parent_id = p.id WHERE c.id = NEW.category_id)`
    const body = `
      UPDATE Transactions SET
        is_budgetary = CASE WHEN ${flagExpr('exclude_budget')} = 1 THEN 0 ELSE is_budgetary END,
        is_maaser_obligated = CASE WHEN ${flagExpr('exclude_maaser')} = 1 THEN 0 ELSE is_maaser_obligated END
      WHERE id = NEW.id;`
    if (hasCategories) db.exec(`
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
