import { describe, expect, it } from 'vitest';
import { passwordRule, validateEmail, validateLicence, validateName, validatePhone } from './validation';

describe('phone', () => {
  it.each([['0803 000 0000', '+2348030000000'], ['+2348030000000', '+2348030000000'], ['2348030000000', '+2348030000000'], ['803-000-0000', '+2348030000000']])('accepts %s', (raw, dest) =>
    expect(validatePhone('+234', raw).dest).toBe(dest));
  it.each([['0603 000 0000', /start with 070/], ['0803 000 000', /too short/], ['0803 000 00000', /too long/], ['08o3', /digits only/], ['+233201234567', /different country/]])('rejects %s', (raw, msg) =>
    expect(validatePhone('+234', raw).err).toMatch(msg));
  it('handles other countries', () => {
    expect(validatePhone('+233', '020 123 4567').dest).toBe('+233201234567');
    expect(validatePhone('+44', '07700 900123').dest).toBe('+447700900123');
  });
  it('masks for display', () => expect(validatePhone('+234', '08030000123').display).toBe('+234 ••• •••• 123'));
});

describe('email', () => {
  it('suggests typo fixes and blocks throwaway inboxes', () => {
    expect(validateEmail('ada@gmial.com').fix).toBe('ada@gmail.com');
    expect(validateEmail('x@mailinator.com').err).toMatch(/permanent/);
    expect(validateEmail('a..b@x.com').err).toBeTruthy();
    expect(validateEmail(' Ada@Example.com ').value).toBe('ada@example.com');
  });
});

describe('names, passwords, licence', () => {
  it('names allow Nigerian spellings and reject digits', () => {
    expect(validateName('Ọlá', 'your first name').ok).toBe(true);
    expect(validateName("Ng'ozi-Eze", 'your last name').ok).toBe(true);
    expect(validateName('A1', 'your first name').err).toBeTruthy();
  });
  it('passwords', () => {
    expect(passwordRule('short')).toMatch(/8/);
    expect(passwordRule('aaaaaaaa')).toMatch(/repetitive/);
    expect(passwordRule('password1')).toMatch(/common/);
    expect(passwordRule('ada@example.com', 'ada@example.com')).toMatch(/email/);
    expect(passwordRule('Wh1te-Coat-22')).toBe('');
  });
  it('licence is optional but clean', () => {
    expect(validateLicence('').value).toBe('');
    expect(validateLicence('mdcn/12345').value).toBe('MDCN/12345');
    expect(validateLicence('<script>').err).toBeTruthy();
  });
});
