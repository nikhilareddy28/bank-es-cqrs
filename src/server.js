const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('./db');

const app = express();
const PORT = process.env.API_PORT || 8080;

app.use(express.json());

/* ================= HEALTH CHECK ================= */
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: "OK", database: "connected" });
  } catch (err) {
    res.status(500).json({ status: "ERROR", database: "disconnected" });
  }
});

/* ================= CREATE ACCOUNT ================= */
app.post('/api/accounts', async (req, res) => {
  const { accountId, ownerName, initialBalance, currency } = req.body;

  if (!accountId || !ownerName || initialBalance == null || !currency) {
    return res.status(400).json({ error: "Invalid request body" });
  }

  try {
    const existing = await pool.query(
      'SELECT 1 FROM events WHERE aggregate_id = $1 LIMIT 1',
      [accountId]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({ error: "Account already exists" });
    }

    const eventId = uuidv4();

    await pool.query(
      `INSERT INTO events
       (event_id, aggregate_id, aggregate_type, event_type, event_data, event_number)
       VALUES ($1, $2, 'BankAccount', 'AccountCreated', $3, 1)`,
      [
        eventId,
        accountId,
        JSON.stringify({ ownerName, initialBalance, currency })
      ]
    );

    await pool.query(
      `INSERT INTO account_summaries
       (account_id, owner_name, balance, currency, status, version)
       VALUES ($1, $2, $3, $4, 'OPEN', 1)`,
      [accountId, ownerName, initialBalance, currency]
    );

    res.status(202).json({ message: "Account created" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/* ================= DEPOSIT ================= */
app.post('/api/accounts/:accountId/deposit', async (req, res) => {
  const { accountId } = req.params;
  const { amount, description, transactionId } = req.body;

  if (!amount || amount <= 0 || !transactionId) {
    return res.status(400).json({ error: "Invalid deposit request" });
  }

  try {
    const eventsResult = await pool.query(
      'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number',
      [accountId]
    );

    if (eventsResult.rows.length === 0) {
      return res.status(404).json({ error: "Account not found" });
    }

    let balance = 0;
    let eventNumber = 0;
    let status = 'OPEN';

    for (const event of eventsResult.rows) {
      eventNumber = event.event_number;

      if (event.event_type === 'AccountCreated') {
        balance = event.event_data.initialBalance;
      }

      if (event.event_type === 'MoneyDeposited') {
        balance += event.event_data.amount;
      }

      if (event.event_type === 'MoneyWithdrawn') {
        balance -= event.event_data.amount;
      }

      if (event.event_type === 'AccountClosed') {
        status = 'CLOSED';
      }
    }

    if (status === 'CLOSED') {
      return res.status(409).json({ error: "Account is closed" });
    }

    const newEventId = uuidv4();
    const newEventNumber = eventNumber + 1;

    // 🔒 Concurrency Protected Insert
    try {
      await pool.query(
        `INSERT INTO events
         (event_id, aggregate_id, aggregate_type, event_type, event_data, event_number)
         VALUES ($1, $2, 'BankAccount', 'MoneyDeposited', $3, $4)`,
        [
          newEventId,
          accountId,
          JSON.stringify({ amount, description, transactionId }),
          newEventNumber
        ]
      );
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({
          error: "Concurrency conflict. Please retry."
        });
      }
      throw err;
    }

    await pool.query(
      `UPDATE account_summaries
       SET balance = balance + $1, version = version + 1
       WHERE account_id = $2`,
      [amount, accountId]
    );

    res.status(202).json({ message: "Deposit successful" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/* ================= WITHDRAW ================= */
app.post('/api/accounts/:accountId/withdraw', async (req, res) => {
  const { accountId } = req.params;
  const { amount, description, transactionId } = req.body;

  if (!amount || amount <= 0 || !transactionId) {
    return res.status(400).json({ error: "Invalid withdraw request" });
  }

  try {
    const eventsResult = await pool.query(
      'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number',
      [accountId]
    );

    if (eventsResult.rows.length === 0) {
      return res.status(404).json({ error: "Account not found" });
    }

    let balance = 0;
    let eventNumber = 0;
    let status = 'OPEN';

    for (const event of eventsResult.rows) {
      eventNumber = event.event_number;

      if (event.event_type === 'AccountCreated') {
        balance = event.event_data.initialBalance;
      }

      if (event.event_type === 'MoneyDeposited') {
        balance += event.event_data.amount;
      }

      if (event.event_type === 'MoneyWithdrawn') {
        balance -= event.event_data.amount;
      }

      if (event.event_type === 'AccountClosed') {
        status = 'CLOSED';
      }
    }

    if (status === 'CLOSED') {
      return res.status(409).json({ error: "Account is closed" });
    }

    if (balance - amount < 0) {
      return res.status(409).json({ error: "Insufficient funds" });
    }

    const newEventId = uuidv4();
    const newEventNumber = eventNumber + 1;

    await pool.query(
      `INSERT INTO events
       (event_id, aggregate_id, aggregate_type, event_type, event_data, event_number)
       VALUES ($1, $2, 'BankAccount', 'MoneyWithdrawn', $3, $4)`,
      [
        newEventId,
        accountId,
        JSON.stringify({ amount, description, transactionId }),
        newEventNumber
      ]
    );

    await pool.query(
      `UPDATE account_summaries
       SET balance = balance - $1, version = version + 1
       WHERE account_id = $2`,
      [amount, accountId]
    );

    res.status(202).json({ message: "Withdraw successful" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/* ================= GET ACCOUNT (READ MODEL) ================= */
app.get('/api/accounts/:accountId', async (req, res) => {
  const { accountId } = req.params;

  try {
    const result = await pool.query(
      'SELECT * FROM account_summaries WHERE account_id = $1',
      [accountId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Account not found" });
    }

    res.json(result.rows[0]);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/* ================= GET EVENT STREAM ================= */
app.get('/api/accounts/:accountId/events', async (req, res) => {
  const { accountId } = req.params;

  try {
    const result = await pool.query(
      'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number',
      [accountId]
    );

    res.json(result.rows);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
/* ================= CLOSE ACCOUNT ================= */
app.post('/api/accounts/:accountId/close', async (req, res) => {
  const { accountId } = req.params;
  const { reason } = req.body;

  try {
    const eventsResult = await pool.query(
      'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number',
      [accountId]
    );

    if (eventsResult.rows.length === 0) {
      return res.status(404).json({ error: "Account not found" });
    }

    let balance = 0;
    let eventNumber = 0;
    let status = 'OPEN';

    for (const event of eventsResult.rows) {
      eventNumber = event.event_number;

      if (event.event_type === 'AccountCreated') {
        balance = event.event_data.initialBalance;
      }

      if (event.event_type === 'MoneyDeposited') {
        balance += event.event_data.amount;
      }

      if (event.event_type === 'MoneyWithdrawn') {
        balance -= event.event_data.amount;
      }

      if (event.event_type === 'AccountClosed') {
        status = 'CLOSED';
      }
    }

    if (status === 'CLOSED') {
      return res.status(409).json({ error: "Account already closed" });
    }

    if (balance !== 0) {
      return res.status(409).json({ error: "Account balance must be zero to close" });
    }

    const newEventId = uuidv4();
    const newEventNumber = eventNumber + 1;

    await pool.query(
      `INSERT INTO events
       (event_id, aggregate_id, aggregate_type, event_type, event_data, event_number)
       VALUES ($1, $2, 'BankAccount', 'AccountClosed', $3, $4)`,
      [
        newEventId,
        accountId,
        JSON.stringify({ reason }),
        newEventNumber
      ]
    );

    await pool.query(
      `UPDATE account_summaries
       SET status = 'CLOSED', version = version + 1
       WHERE account_id = $1`,
      [accountId]
    );

    res.status(202).json({ message: "Account closed successfully" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/* ================= TIME TRAVEL BALANCE ================= */
app.get('/api/accounts/:accountId/balance-at/:timestamp', async (req, res) => {
  const { accountId, timestamp } = req.params;

  try {
    const result = await pool.query(
      `SELECT * FROM events
       WHERE aggregate_id = $1
       AND timestamp <= $2
       ORDER BY event_number`,
      [accountId, timestamp]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Account not found or no events before timestamp" });
    }

    let balance = 0;

    for (const event of result.rows) {
      if (event.event_type === 'AccountCreated') {
        balance = event.event_data.initialBalance;
      }

      if (event.event_type === 'MoneyDeposited') {
        balance += event.event_data.amount;
      }

      if (event.event_type === 'MoneyWithdrawn') {
        balance -= event.event_data.amount;
      }
    }

    res.json({
      accountId,
      balanceAt: balance,
      timestamp
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
/* ================= START SERVER ================= */
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});