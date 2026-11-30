import http.client
import io
import unittest
from contextlib import closing, redirect_stderr
from http.server import ThreadingHTTPServer
from threading import Thread

from bridge import ChartHandler, browser_assets


class BridgeHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), ChartHandler)
        cls.server.assets, cls.server.policy = browser_assets()
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def get(self, path):
        with closing(http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)) as conn:
            conn.request('GET', path)
            response = conn.getresponse()
            return response.status, response.getheader('Content-Type'), response.read()

    def test_browser_can_fetch_the_tab_icon(self):
        status, content_type, icon = self.get('/favicon.ico')
        self.assertEqual((status, content_type), (200, 'image/x-icon'))
        self.assertEqual(icon[:4], bytes((0, 0, 1, 0)))

    def test_missing_requests_log_the_route_without_the_query(self):
        log = io.StringIO()
        with redirect_stderr(log):
            status, _, _ = self.get('/missing.js?value=do-not-log')
        self.assertEqual(status, 404)
        self.assertIn("GET '/missing.js' -> 404", log.getvalue())
        self.assertNotIn('do-not-log', log.getvalue())
