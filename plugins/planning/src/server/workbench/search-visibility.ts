// Mirror shared/shell/registration.hasContactData in PostgreSQL. JS word
// boundaries use ASCII digits, letters and underscore even next to Chinese.
// A local number already matches after an optional country prefix. Keep the
// three expressions separate so PG need not run a large alternation per field.
export const searchContactPatterns = [
  String.raw`[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}`,
  String.raw`(?:\([0-9]{2,4}\)|(?:^|[^a-zA-Z0-9_])[0-9]{2,4})[\s.-][0-9]{2,4}[\s.-][0-9]{3,4}(?:$|[^a-zA-Z0-9_])`,
  String.raw`\+[0-9]{8,15}(?:$|[^a-zA-Z0-9_])`,
];
