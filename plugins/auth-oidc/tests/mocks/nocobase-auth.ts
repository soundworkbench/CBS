export class BaseAuth {
  ctx: Record<string, unknown>;
  authenticator: Record<string, unknown>;
  userCollection: { repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> } };

  constructor(config: {
    ctx: Record<string, unknown>;
    authenticator: Record<string, unknown>;
    userCollection?: { repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> } };
  }) {
    this.ctx = config.ctx;
    this.authenticator = config.authenticator;
    this.userCollection = config.userCollection as {
      repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> };
    };
  }

  get userRepository() {
    return this.userCollection.repository;
  }

  async check() {
    return this.userRepository.findOne({ filter: { id: 1 } });
  }
}
