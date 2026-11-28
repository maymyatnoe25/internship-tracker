/** Errors the rest of the app can recognise and turn into proper HTTP responses later. */
export class ValidationError extends Error {
  constructor(readonly issues: { field: string; message: string }[]) {
    super(issues.map((i) => `${i.field}: ${i.message}`).join('; '));
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string, id: number) {
    super(`${what} ${id} not found`);
    this.name = 'NotFoundError';
  }
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Cannot move an application from "${from}" to "${to}"`);
    this.name = 'InvalidTransitionError';
  }
}