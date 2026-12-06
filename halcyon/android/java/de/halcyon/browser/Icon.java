package de.halcyon.browser;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;

/** Small line icons drawn on a 24×24 grid, so the app needs no image files and looks the same on every phone. */
final class Icon extends Drawable {
    static final int BACK = 0, FORWARD = 1, RELOAD = 2, CLOSE = 3, HOME = 4, MENU = 5, LEAF = 6, PLUS = 7,
            STAR = 8, STAR_ON = 9, UP = 10, DOWN = 11, SHIELD = 12, SEARCH = 13;

    private final int type;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final int size;

    Icon(int type, int color, int sizePx) {
        this.type = type;
        this.size = sizePx;
        paint.setColor(color);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
    }

    @Override
    public int getIntrinsicWidth() {
        return size;
    }

    @Override
    public int getIntrinsicHeight() {
        return size;
    }

    @Override
    public void draw(Canvas c) {
        Rect b = getBounds();
        float s = Math.min(b.width(), b.height()) / 24f;
        c.save();
        c.translate(b.left + (b.width() - 24 * s) / 2f, b.top + (b.height() - 24 * s) / 2f);
        c.scale(s, s);
        paint.setStrokeWidth(2f);
        paint.setStyle(Paint.Style.STROKE);
        path.reset();
        switch (type) {
            case BACK:
                c.drawLine(19, 12, 5, 12, paint);
                poly(c, false, 11, 6, 5, 12, 11, 18);
                break;
            case FORWARD:
                c.drawLine(5, 12, 19, 12, paint);
                poly(c, false, 13, 6, 19, 12, 13, 18);
                break;
            case RELOAD:
                c.drawArc(new RectF(5, 5, 19, 19), 0, 270, false, paint);
                poly(c, false, 9.5f, 2, 12.5f, 5, 9.5f, 8);
                break;
            case CLOSE:
                c.drawLine(6, 6, 18, 18, paint);
                c.drawLine(18, 6, 6, 18, paint);
                break;
            case HOME:
                poly(c, false, 3.5f, 11.5f, 12, 4, 20.5f, 11.5f);
                poly(c, false, 6, 10, 6, 20, 18, 20, 18, 10);
                c.drawLine(10.5f, 20, 10.5f, 15, paint);
                c.drawLine(10.5f, 15, 13.5f, 15, paint);
                c.drawLine(13.5f, 15, 13.5f, 20, paint);
                break;
            case MENU:
                paint.setStyle(Paint.Style.FILL);
                c.drawCircle(12, 5, 1.9f, paint);
                c.drawCircle(12, 12, 1.9f, paint);
                c.drawCircle(12, 19, 1.9f, paint);
                break;
            case LEAF:
                path.moveTo(4.5f, 19.5f);
                path.cubicTo(4.5f, 9.5f, 10.5f, 4, 20, 4);
                path.cubicTo(20, 13.5f, 14.5f, 19.5f, 4.5f, 19.5f);
                path.close();
                c.drawPath(path, paint);
                c.drawLine(4.5f, 19.5f, 14, 10, paint);
                break;
            case PLUS:
                c.drawLine(12, 5, 12, 19, paint);
                c.drawLine(5, 12, 19, 12, paint);
                break;
            case STAR:
            case STAR_ON:
                for (int i = 0; i < 10; i++) {
                    double a = Math.PI / 5 * i - Math.PI / 2;
                    float r = i % 2 == 0 ? 9.5f : 4.2f;
                    float x = 12 + (float) (r * Math.cos(a)), y = 13 + (float) (r * Math.sin(a));
                    if (i == 0) path.moveTo(x, y);
                    else path.lineTo(x, y);
                }
                path.close();
                if (type == STAR_ON) paint.setStyle(Paint.Style.FILL_AND_STROKE);
                c.drawPath(path, paint);
                break;
            case UP:
                poly(c, false, 6, 15, 12, 9, 18, 15);
                break;
            case DOWN:
                poly(c, false, 6, 9, 12, 15, 18, 9);
                break;
            case SHIELD:
                path.moveTo(12, 3);
                path.lineTo(19, 6);
                path.lineTo(19, 11);
                path.cubicTo(19, 16, 16, 19.5f, 12, 21);
                path.cubicTo(8, 19.5f, 5, 16, 5, 11);
                path.lineTo(5, 6);
                path.close();
                c.drawPath(path, paint);
                poly(c, false, 9, 12, 11.2f, 14.2f, 15.5f, 9.8f);
                break;
            case SEARCH:
                c.drawCircle(10.5f, 10.5f, 6, paint);
                c.drawLine(15, 15, 20, 20, paint);
                break;
            default:
                break;
        }
        c.restore();
    }

    private void poly(Canvas c, boolean close, float... xy) {
        path.reset();
        path.moveTo(xy[0], xy[1]);
        for (int i = 2; i < xy.length; i += 2) path.lineTo(xy[i], xy[i + 1]);
        if (close) path.close();
        c.drawPath(path, paint);
    }

    @Override
    public void setAlpha(int alpha) {
        paint.setAlpha(alpha);
        invalidateSelf();
    }

    @Override
    public void setColorFilter(ColorFilter cf) {
        paint.setColorFilter(cf);
        invalidateSelf();
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }
}
