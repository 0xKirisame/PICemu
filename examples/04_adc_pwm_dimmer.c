/*
 * PIC24 Lab - Potentiometer to PWM Dimmer
 *
 * Lab bench:
 *   Potentiometer -> AN0 / RA0 (0..3.3 V)
 *   PWM1 (OC1)    -> RP13 / RB13 (pin 24), Timer2, 1024 steps, ~22.5 kHz
 *   PWM2 (OC2)    -> RP6  / RB6  (pin 15, LED D6), complementary duty
 *   UART1         -> RP14 (TX) / RP15 (RX)
 *
 * Move the AN0 slider and watch the PWM gauges and the Logic Analyzer.
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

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

int main(void)
{
    unsigned int value, last = 0xFFFF, i;
    volatile unsigned int settle;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR6bits.RP13R = 18;           /* OC1 -> RP13 (RB13, pin 24) */
    RPOR3bits.RP6R  = 19;           /* OC2 -> RP6  (RB6, LED D6)  */
    RPOR7bits.RP14R = 3;            /* U1TX -> RP14 */
    RPINR18bits.U1RXR = 15;         /* U1RX <- RP15 */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISBbits.TRISB13 = 0;
    TRISBbits.TRISB6 = 0;

    /* UART */
    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    /* PWM timebase: Timer2, prescaler 1:1, 1024 counts -> 22.5 kHz */
    PR2 = 1023;
    TMR2 = 0;
    OC1RS = 512; OC1R = 512; OC1CON = 0x0006;   /* PWM, Timer2 */
    OC2RS = 512; OC2R = 512; OC2CON = 0x0006;
    T2CON = 0x8000;                              /* TON = 1 */

    /* ADC: AN0, 10-bit, manual sample, FRC conversion clock */
    AD1PCFGL = 0x1E3E;              /* AN0 analog; AN1, AN2..5, AN9..12 digital */
    AD1CON1 = 0x0000;
    AD1CON1bits.AD12B = 0;
    AD1CON1bits.FORM = 0;
    AD1CON1bits.SSRC = 0;
    AD1CON2 = 0x0000;
    AD1CON3 = 0x0002;
    AD1CHS0 = 0x0000;               /* CH0SA = AN0 */
    AD1CON1bits.ADON = 1;

    uart_puts("ADC -> PWM dimmer ready. Move AN0 (potentiometer).\r\n");

    for (;;) {
        AD1CON1bits.SAMP = 1;
        for (settle = 0; settle < 12; settle++) { }   /* sampling time */
        AD1CON1bits.SAMP = 0;
        while (!AD1CON1bits.DONE) { }
        value = ADC1BUF0 & 0x03FF;
        OC1RS = value;
        OC2RS = 1023 - value;

        if (value > last + 16 || value + 16 < last) {
            last = value;
            uart_puts("ADC = ");
            uart_putdec(value);
            uart_puts("  duty = ");
            uart_putdec((unsigned int)(((unsigned long)value * 100UL) / 1023UL));
            uart_puts("%\r\n");
        }
    }
}
