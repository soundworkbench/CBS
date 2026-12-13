interface Matrix {version: number; cases: {id: string; role: string; automation: {type: string; file: string}[]}[]}
export function validateMatrix(value: unknown): Matrix;
export function readMatrix(): Matrix;
export function checkMatrix(): void;
