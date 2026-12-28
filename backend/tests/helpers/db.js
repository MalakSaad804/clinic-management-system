
const mongoose = require('mongoose');

let mongod;

async function connect() {
  let uri = process.env.MONGO_URI_TEST;

  if (!uri) {
    const {
      MongoMemoryReplSet,
    } = require('mongodb-memory-server');

    mongod = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
        storageEngine: 'wiredTiger',
      },
    });

    uri = mongod.getUri('clinic_test');
  }

  const database = new URL(uri).pathname.slice(1);

  if (database !== 'clinic_test') {
    throw new Error('Unsafe test database. Connection refused.');
  }

  await mongoose.connect(uri);

  const hello = await mongoose.connection.db
    .admin()
    .command({ hello: 1 });

  if (!hello.setName && hello.msg !== 'isdbgrid') {
    await mongoose.disconnect();
    throw new Error('Tests require transaction-enabled MongoDB');
  }

  await Promise.all(
    Object.values(mongoose.models).map((m) => m.init())
  );
}

async function clear() {
  if (mongoose.connection.readyState !== 1) return;

  if (mongoose.connection.name !== 'clinic_test') {
    throw new Error('Unsafe database cleanup refused');
  }

  await Promise.all(
    Object.values(mongoose.connection.collections)
      .map((c) => c.deleteMany({}))
  );
}

async function close() {
  try {
    if (
      !mongod &&
      mongoose.connection.readyState === 1 &&
      mongoose.connection.name === 'clinic_test'
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();

    if (mongod) {
      await mongod.stop();
      mongod = null;
    }
  }
}

module.exports = { connect, clear, close };
