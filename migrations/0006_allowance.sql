-- Neurons used by this app on each UTC day, to estimate what is left of the free 10,000
CREATE TABLE allowance (day TEXT PRIMARY KEY, neurons REAL NOT NULL) WITHOUT ROWID;
