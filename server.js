require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// ---------- MONGODB CONNECTION ----------
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb+srv://USERNAME:PASSWORD@cluster.mongodb.net/collectorDB?retryWrites=true&w=majority';
mongoose.connect(MONGODB_URI)
  .then(() => console.log('✅ MongoDB Connected'))
  .catch(err => console.error('❌ DB Error:', err));

// ---------- SCHEMAS ----------
const commandSchema = new mongoose.Schema({
  action: String,
  data: String,
  status: { type: String, default: 'pending' }, // pending, processing, done
  result_text: String,
  result_file_base64: String,
  result_file_type: String,
  created_at: { type: Date, default: Date.now },
  executed_at: Date
});
const Command = mongoose.model('Command', commandSchema);

const dataEntrySchema = new mongoose.Schema({
  type: String,
  content: String,
  timestamp: { type: Date, default: Date.now }
});
const DataEntry = mongoose.model('DataEntry', dataEntrySchema);

// ---------- In-Memory Screen Cache ----------
let latestScreenFrame = null;

// ---------- API ROUTES ----------

// 1. Create Command (Website se)
app.post('/api/command/create', async (req, res) => {
  const { action, data } = req.body;
  if (!action) return res.status(400).json({ error: 'No action' });
  const cmd = new Command({ action, data, status: 'pending' });
  await cmd.save();
  res.json({ id: cmd._id, status: 'queued' });
});

// 2. Poll Command (Android se)
app.get('/api/command/poll', async (req, res) => {
  const cmd = await Command.findOne({ status: 'pending' }).sort({ created_at: 1 });
  if (cmd) {
    cmd.status = 'processing';
    await cmd.save();
    res.json({ id: cmd._id, action: cmd.action, data: cmd.data || '' });
  } else {
    res.json({ action: null });
  }
});

// 3. Submit Result (Android se)
app.post('/api/command/result', async (req, res) => {
  const { id, result_text, result_file_base64, result_file_type } = req.body;
  const cmd = await Command.findById(id);
  if (!cmd) return res.status(404).json({ error: 'Not found' });
  cmd.status = 'done';
  cmd.result_text = result_text || '';
  if (result_file_base64) {
    cmd.result_file_base64 = result_file_base64;
    cmd.result_file_type = result_file_type || 'image/jpeg';
  }
  cmd.executed_at = new Date();
  await cmd.save();

  // Save to DataEntry for Dashboard
  if (result_text && result_text.length > 10) {
    const entry = new DataEntry({ type: cmd.action, content: result_text.substring(0, 500) });
    await entry.save();
  }
  res.json({ status: 'ok' });
});

// 4. Get History (Website ke liye)
app.get('/api/command/history', async (req, res) => {
  const cmds = await Command.find().sort({ created_at: -1 }).limit(50);
  res.json(cmds.map(c => ({
    id: c._id,
    action: c.action,
    status: c.status,
    result_text: c.result_text ? c.result_text.substring(0, 150) : '',
    has_file: !!c.result_file_base64,
    created_at: c.created_at.toLocaleTimeString()
  })));
});

// 5. Serve File (Base64 se image/audio)
app.get('/api/command/file/:id', async (req, res) => {
  const cmd = await Command.findById(req.params.id);
  if (!cmd || !cmd.result_file_base64) return res.status(404).send('File not found');
  const buffer = Buffer.from(cmd.result_file_base64, 'base64');
  res.set('Content-Type', cmd.result_file_type || 'image/jpeg');
  res.send(buffer);
});

// 6. Dashboard Stats
app.get('/api/stats', async (req, res) => {
  const total = await DataEntry.countDocuments();
  const totalCmds = await Command.countDocuments();
  const pending = await Command.countDocuments({ status: 'pending' });
  const files = await Command.countDocuments({ result_file_base64: { $ne: null } });
  res.json({ total_entries: total, total_commands: totalCmds, pending, total_files: files });
});

// 7. Latest Data Feed
app.get('/api/data/latest', async (req, res) => {
  const entries = await DataEntry.find().sort({ timestamp: -1 }).limit(20);
  res.json(entries.map(e => ({
    type: e.type,
    content: e.content.substring(0, 150),
    timestamp: e.timestamp.toLocaleString()
  })));
});

// 8. Live Screen Upload (Android se)
app.post('/api/screen/upload', async (req, res) => {
  const { image_base64 } = req.body;
  if (!image_base64) return res.status(400).json({ error: 'No image' });
  latestScreenFrame = image_base64;
  res.json({ status: 'ok' });
});

// 9. Live Screen Fetch (Website se)
app.get('/api/screen/latest', (req, res) => {
  if (!latestScreenFrame) return res.status(404).send('No frame');
  const buffer = Buffer.from(latestScreenFrame, 'base64');
  res.set('Content-Type', 'image/jpeg');
  res.send(buffer);
});

// ---------- START SERVER ----------
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));