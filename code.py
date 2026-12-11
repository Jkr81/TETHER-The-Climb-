import time, board, busio, digitalio

uart1 = busio.UART(board.TX, board.RX, baudrate=9600, timeout=0.20)
uart2 = busio.UART(board.D10, board.D11, baudrate=9600, timeout=0.20)

def btn(pin):
    b = digitalio.DigitalInOut(pin)
    b.switch_to_input(pull=digitalio.Pull.UP)
    return b

btn_red, btn_blue = btn(board.D3), btn(board.D4)
led = digitalio.DigitalInOut(board.D13)
led.switch_to_output()

def read_distance_mm(uart):
    uart.reset_input_buffer(); uart.write(b'\x55')
    data = bytearray(); deadline = time.monotonic() + 0.20
    while len(data) < 2 and time.monotonic() < deadline:
        part = uart.read(2 - len(data))
        if part: data.extend(part)
    if len(data) != 2: return -1
    mm = (data[0] << 8) | data[1]
    return mm if 20 <= mm <= 4500 else -1

while True:
    r = read_distance_mm(uart1); time.sleep(0.03)
    l = read_distance_mm(uart2)
    red, blue = int(not btn_red.value), int(not btn_blue.value)
    led.value = bool(red or blue)
    print('{},{},{},{}'.format(r, l, red, blue))
    time.sleep(0.03)