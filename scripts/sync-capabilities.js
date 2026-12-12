#!/usr/bin/env node
// Copies the permission table into the browser bundle's folder.
//
// server/capabilities.js is the source: the API function requires it from server/, so the
// Vercel function bundle never needs a file outside its own directory. CRA will not import
// from outside src/, so the browser gets a byte-for-byte copy. src/utils/capabilitiesCopy.test.js
// fails the build if the copy drifts. Run this after every edit to server/capabilities.js.
const fs = require('fs');
const path = require('path');

const source = path.join(__dirname, '..', 'server', 'capabilities.js');
const target = path.join(__dirname, '..', 'src', 'utils', 'capabilities.js');
fs.copyFileSync(source, target);
console.log('capabilities copied to src/utils/capabilities.js');
