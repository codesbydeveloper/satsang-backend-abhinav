const express = require('express');
const { publishedPdfs } = require('../utils/learnPdfs');

// Learn tab for the app (Milestone 3). Part 1: the Sanatan PDF library.
const router = express.Router();

// Published PDFs in display order. Public (Explore mode too), like the music and the Dress Up catalogue: nothing
// personal here. url contains the content hash: download once, cache offline by id + version.
router.get('/learn/sanatan-pdfs', async (_req, res) => {
  res.json({ pdfs: await publishedPdfs() });
});

module.exports = router;
