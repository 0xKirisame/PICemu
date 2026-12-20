/*
 * PIC24 Lab - Pushbuttons, INT1 and Change Notification
 *
 * Lab bench:
 *   LEDs D0..D7 -> RB0..RB7
 *   S1 -> RB8 (INT1, negative edge): increment the binary counter on the LEDs
 *   S2 -> RB9 (CN21): reset the counter to zero
 *   UART1 -> RP14 (TX) / RP15 (RX)
 *
 * S1 and S2 are active-low with pull-ups (the bench has 10k pull-ups; the internal
 * CN pull-ups are also enabled so the same code works on a real breadboard).
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

static volatile unsigned int count = 0;
static volatile unsigned int pressed = 0;
static volatile unsigned int reset_seen = 0;

static void uart_puts(const char *s)
{
    while (*s) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)*s++;
    }
}

static void uart_putdec(unsigned int v)
{
    char buf[6];
    int i = 0;
    if (v == 0) buf[i++] = '0';
    while (v) { buf[i++] = (char)('0' + (v % 10)); v /= 10; }
    while (i) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)buf[--i];
    }
}

/* S1: external interrupt 1, falling edge */
void __attribute__((interrupt, auto_psv)) _INT1Interrupt(void)
{
    IFS1bits.INT1IF = 0;
    count = (count + 1) & 0x00FF;
    pressed = 1;
}

/* S2: change notification on CN21 (RB9) */
void __attribute__((interrupt, auto_psv)) _CNInterrupt(void)
{
    IFS1bits.CNIF = 0;
    count = 0;
    reset_seen = 1;
}

int main(void)
{
    AD1PCFGL = 0x1E3F;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR7bits.RP14R = 3;            /* U1TX -> RP14 */
    RPINR18bits.U1RXR = 15;         /* U1RX <- RP15 */
    RPINR0bits.INT1R = 8;           /* INT1 on RP8 (RB8, S1) */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISB |= 0x0F00;                /* RB8..RB11 are inputs (S1..S4) */
    TRISB &= 0xFF00;                /* RB0..RB7 are outputs (LEDs)  */
    LATB &= 0xFF00;

    CNPU2bits.CN21PUE = 1;          /* pull-up on RB9 / S2 */
    CNPU2bits.CN22PUE = 1;          /* pull-up on RB8 / S1 */
    CNEN2bits.CN21IE = 1;           /* S2 change notification */
    IFS1bits.CNIF = 0;
    IEC1bits.CNIE = 1;

    INTCON2bits.INT1EP = 1;         /* negative edge */
    IFS1bits.INT1IF = 0;
    IEC1bits.INT1IE = 1;

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    uart_puts("Button counter ready.\r\n");
    uart_puts("S1 (RB8) = +1 on INT1, S2 (RB9) = reset on CN\r\n");

    for (;;) {
        if (pressed) {
            pressed = 0;
            LATB = (LATB & 0xFF00) | count;
            uart_puts("INT1! count = ");
            uart_putdec(count);
            uart_puts("\r\n");
        }
        if (reset_seen) {
            reset_seen = 0;
            LATB &= 0xFF00;
            uart_puts("CN21! counter cleared\r\n");
        }
    }
}
